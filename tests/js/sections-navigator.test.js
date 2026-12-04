const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const builder = require('./helpers/builder');
const mountCanvas = require('./helpers/canvas');
const navigatorScript = fs.readFileSync(path.join(__dirname, '../../assets/js/sections-navigator.js'), 'utf8');
const conversion = require('../../assets/js/canvas-conversion');

function workspace(t, sections, config = {}) {
	return builder(t, sections, {
		config: { sectionsNavigator: true, ...config },
		beforeInit(win) {
			win.eval(navigatorScript);
			win.gtPbCanvasConversion = conversion;
		}
	});
}

function command(b, index, label) {
	const doc = b.window.document;
	doc.querySelector('[data-index="' + index + '"] [data-action="more"]').click();
	const root = doc.querySelector('.md-pb-outline-menu-host').shadowRoot;
	const action = [...root.querySelectorAll('[role="menuitem"]')].find(node => node.textContent === label);
	assert.ok(action, label);
	action.click();
}

test('duplicate linked names get context and a local rename keeps their stored source', t => {
	const sections = [0, 1].map(() => ({
		blockId: 32, blockSlug: 'reusable', name: 'Reusable', sourceName: 'Library source',
		content: '', css: '', js: ''
	}));
	const b = workspace(t, sections);
	const doc = b.window.document;
	assert.match(doc.querySelector('[data-index="1"] [data-action="select"]').title, /Linked.*Library source.*Occurrence 2 of 2/);
	command(b, 1, 'Rename section');
	const rename = doc.querySelector('.md-pb-index-rename-input');
	rename.value = 'Second placement';
	rename.dispatchEvent(new b.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
	b.control('apply').click();
	const payload = b.requests.at(-1).sections;
	assert.deepEqual(payload.map(({name, blockSlug, blockId, content}) => [name, blockSlug, blockId, content]), [
		['Reusable', 'reusable', 32, ''],
		['Second placement', 'reusable', 32, '']
	]);
});

test('outline search keeps document order and cannot reorder a filtered result', t => {
	const b = workspace(t, [
		{ name: '', content: '<section><h2>Found first</h2><script>throw Error("must not run")</script></section>' },
		{ name: 'CSS helper', content: '', css: '.test{color:red}' },
		{ name: '', content: '<p>Found last</p>' }
	]);
	const doc = b.window.document;
	const searchToggle = doc.querySelector('.md-pb-outline-search-toggle');
	searchToggle.click();
	const search = doc.querySelector('.md-pb-outline-search input');
	assert.equal(doc.activeElement, search);
	search.value = 'found';
	search.dispatchEvent(new b.window.Event('input', { bubbles: true }));
	assert.equal(b.control('section-count').textContent, '2 of 3 sections');
	assert.deepEqual([...doc.querySelectorAll('.md-pb-index-item')].map(row=>row.dataset.index), ['0','2']);
	b.key('ArrowDown', { altKey: true });
	assert.equal(b.draft(), null);
	assert.equal(b.control('save-status').textContent, 'All changes saved');
	search.dispatchEvent(new b.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	assert.equal(searchToggle.getAttribute('aria-expanded'), 'false');
	assert.equal(doc.activeElement, searchToggle);
});

test('visibility is undoable and unsafe cross-section HTML cannot be hidden', t => {
	const b = workspace(t, [
		{ name: 'Opening', content: '<div>' },
		{ name: 'Paragraph', kind: 'foreign', typeLabel: 'Paragraph', blockName: 'core/paragraph',
			serialized: '<!-- wp:paragraph {"className":"has-note"} --><p class="has-note">Original</p><!-- /wp:paragraph -->' },
		{ name: 'Closing', content: '</div>' }
	]);
	const doc = b.window.document;
	doc.querySelector('[data-index="0"] [data-action="more"]').click();
	const root = doc.querySelector('.md-pb-outline-menu-host').shadowRoot;
	assert.ok(![...root.querySelectorAll('[role="menuitem"]')].some(x => x.textContent === 'Hide from page'));
	root.activeElement.dispatchEvent(new b.window.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
	assert.equal(root.activeElement.textContent, 'Delete section');
	root.activeElement.dispatchEvent(new b.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	assert.equal(doc.activeElement.dataset.action, 'more');
	b.select(1);
	command(b, 1, 'Hide from page');
	assert.match(doc.querySelector('[data-index="1"] [data-action="select"]').title, /Hidden from page/);
	assert.match(b.draft().sections[1].serialized, /"gtPbbHidden":true/);
	assert.match(b.draft().sections[1].serialized, /<p class="has-note">Original<\/p>/);
	b.key('z', { ctrlKey: true });
	assert.doesNotMatch(doc.querySelector('[data-index="1"] [data-action="select"]').title, /Hidden from page/);
});

test('outline handles fifty sections and saves its keyboard resize outside the page draft', t => {
	const b = workspace(t, Array.from({ length: 52 }, (_, index)=>({name:'Section ' + index})));
	const doc = b.window.document;
	assert.equal(b.control('section-count').textContent, '52 sections');
	const separator = doc.querySelector('[role="separator"]');
	separator.dispatchEvent(new b.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
	assert.equal(separator.getAttribute('aria-valuenow'), '316');
	assert.equal(b.window.localStorage.getItem('gt-pb-outline-height-7'), '316');
	assert.equal(b.draft(), null);
});

test('the old navigator remains available with the flag disabled', t => {
	const b = workspace(t, [{}], { sectionsNavigator: false });
	assert.equal(b.window.document.querySelector('.md-pb-outline-search'), null);
	assert.equal(b.control('toggle-preview').textContent.trim(), '▷ Preview');
	b.control('add-section').click();
	assert.equal(b.control('section-count').textContent, '2');
});

test('mobile style scope keeps the 360px preview and only generates mobile CSS', t => {
	const b = mountCanvas(t, 360, undefined, {}, {
		navigator: true,
		isEmpty: () => false,
		getPreviewViewport: ()=>'360',
		getSelectedUid: ()=>'pb-group',
		sectionName: ()=>'Group fixture'
	});
	b.editor.render();
	b.select('0.1');
	const fields = b.doc.querySelectorAll('.md-pb-toolbar-viewport select');
	assert.equal(fields[0].value, '360');
	assert.equal(b.doc.querySelector('.md-pb-style-cue').textContent, 'Affects all screens');
	fields[1].value = 'mobile';
	fields[1].dispatchEvent(new b.win.Event('change', { bubbles: true }));
	assert.deepEqual(b.viewports, []);
	b.change('font-size', '22px');
	assert.match(b.tree().innerBlocks[0].attributes.css, /@media\s*\(max-width:\s*480px\)/);
	assert.match(b.tree().innerBlocks[0].attributes.css, /\.pb-node-a\.pb-node-a\{font-size:\s*22px/);
	assert.equal(b.tree().innerBlocks[1].attributes.style?.typography?.fontSize, undefined);
	b.change('text', 'Changed at every width');
	assert.match(b.tree().innerBlocks[1].attributes.content, /Changed at every width/);
});

test('an empty page and a saved blank code section have distinct outline states', t => {
	const empty = workspace(t, []);
	assert.equal(empty.control('section-count').textContent, '0 sections');
	assert.match(empty.window.document.querySelector('.md-pb-index-list').textContent, /Add your first section/);
	const blank = workspace(t, [{ name: '', content: '', css: '', js: '' }]);
	assert.equal(blank.control('section-count').textContent, '1 section');
	assert.equal(blank.window.document.querySelector('.md-pb-section-title').textContent, 'Code section');
});
