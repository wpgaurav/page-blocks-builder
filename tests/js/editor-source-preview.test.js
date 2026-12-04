const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const sourceDom = require('../../assets/js/preview-dom.js');
const canvasEditor = require('../../assets/js/canvas-editor.js');

function setup() {
	const { window } = new JSDOM('', { url: 'https://site.example/' });
	window.gtPbPreviewDom = sourceDom;
	window.gtPbCanvasEditor = canvasEditor;
	window.wp = { data: { select: () => ({ getBlockEditingMode: () => 'default' }) } };
	vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../assets/js/editor-source-preview.js'), 'utf8'), { window, URL });
	return { doc: window.document, editing: window.gtPbEditorSourcePreview };
}

test('native text patches only the selected block attribute and keeps inline formatting', () => {
	const { doc, editing } = setup();
	const block = {
		clientId: 'heading', name: 'core/heading',
		attributes: { content: { toHTMLString: () => 'Old <em>heading</em>' }, level: 2, className: 'site-heading' }
	};
	const edit = {
		id: 'heading', name: 'core/heading', field: 'content',
		nativeHtml: 'Old <em>heading</em>', newHtml: 'New <em>heading</em>'
	};
	assert.deepEqual({ ...editing.nativePatch(block, edit, doc) }, { content: 'New <em>heading</em>' });
	assert.equal(editing.nativePatch(block, { ...edit, nativeHtml: 'Stale value' }, doc), null);
	assert.equal(editing.nativePatch(block, { ...edit, newHtml: '<div>Nested block</div>' }, doc), null);
	block.attributes.metadata = { bindings: { content: { source: 'core/post-meta' } } };
	assert.equal(editing.nativePatch(block, edit, doc), null);
});

test('native image replacement updates the attachment and preserves unrelated block settings', () => {
	const { doc, editing } = setup();
	const block = {
		clientId: 'image', name: 'core/image', attributes: { id: 12, url: '/old.png', alt: 'Old', sizeSlug: 'large', align: 'wide' }
	};
	const edit = {
		id: 'image', name: 'core/image', src: '/old.png', alt: 'Old', mediaId: 12,
		image: { id: 29, url: '/new.png', alt: 'New' }
	};
	assert.deepEqual({ ...editing.nativePatch(block, edit, doc) }, { id: 29, url: '/new.png', alt: 'New', sizeSlug: undefined });
	assert.equal(editing.nativePatch(block, { ...edit, mediaId: 5 }, doc), null);
});

test('legacy visual styles preserve an adjacent shared wrapper and existing source CSS', () => {
	const { doc, editing } = setup();
	const html = '<h2 class="custom">Title</h2><p>Adjacent text</p></section>';
	const block = { clientId: 'legacy', attributes: { content: html, css: '.custom{font-weight:700}' } };
	const edit = { id: 'legacy', source: html, path: [0], tagName: 'h2', className: 'custom', property: 'font-size', value: '29px', viewport: 'mobile' };
	const patch = editing.legacyStylePatch(block, edit, doc);
	assert.match(patch.content, /^<h2 class="custom pb-node-[a-z0-9]+">Title<\/h2><p>Adjacent text<\/p><\/section>$/);
	assert.match(patch.css, /^\.custom\{font-weight:700\}/);
	assert.match(patch.css, /@media\(max-width:480px\).*font-size:29px !important/);
	assert.equal(editing.legacyStylePatch(block, { ...edit, source: 'stale' }, doc), null);
	assert.equal(editing.legacyStylePatch(block, { ...edit, value: '29px;display:none' }, doc), null);
});
