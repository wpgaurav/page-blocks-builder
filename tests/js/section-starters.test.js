const assert = require('node:assert/strict');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const starters = require('../../assets/js/section-starters.js');

test('every starter is one plain section with CSS scoped to the chosen class', () => {
	assert.ok(starters.catalog.length >= 7);
	for (const item of starters.catalog) {
		const { content, css } = starters.build(item.id, 'my-starter');
		const doc = new JSDOM('<style>' + css + '</style>' + content).window.document;
		assert.equal(doc.body.children.length, 1);
		assert.equal(doc.body.firstElementChild.tagName, 'SECTION');
		assert.equal(doc.body.firstElementChild.className, 'my-starter');
		assert.equal(doc.body.querySelector('script, style, link, iframe, img, form'), null);
		assert.ok(!content.includes('<!-- wp:'));
		function rulesCheck(rules) {
			for (const rule of rules) {
				if (rule.cssRules) rulesCheck(rule.cssRules);
				else for (const selector of rule.selectorText.split(',')) assert.match(selector.trim(), /^\.my-starter(?:[\s>:#.~+\[]|$)/);
			}
		}
		rulesCheck(doc.styleSheets[0].cssRules);
	}
});

test('a section class must be a valid unused class name', () => {
	const doc = new JSDOM('').window.document;
	const sources = [
		{ content: '<section class="hero-lead freeform">Text</section>' },
		{ serialized: '<!-- wp:core/group --><div class="wp-block-group older-section"></div><!-- /wp:core/group -->' },
		{ css: '@media (min-width: 600px) { .responsive-cards > p {margin:0} }' },
		{ className: 'picked-layout' }
	];
	for (const name of ['', 'two classes', '.hero', '1intro', 'hero-lead', 'older-section', 'responsive-cards', 'picked-layout', 'current-theme']) {
		assert.notEqual(starters.validate(name, sources, doc, ['current-theme']), '');
	}
	assert.equal(starters.validate('hero-lead-contact', sources, doc), '');
	assert.equal(starters.build('intro', 'x" onclick="y'), null);
});

test('the starter picker prompts for a fresh class every time a section is inserted', () => {
	const { window } = new JSDOM('<main></main>');
	const sources = [];
	const root = window.document.querySelector('main');
	starters.mount(root, { getSources: () => sources, onInsert: attrs => sources.push(attrs) });
	const form = root.querySelector('form');
	const input = form.elements.namedItem('section-class');
	const submit = () => form.dispatchEvent(new window.Event('submit', { cancelable: true }));
	submit();
	assert.equal(sources.length, 0);
	assert.equal(input.getAttribute('aria-invalid'), 'true');
	input.value = 'home-intro';
	submit();
	assert.equal(sources.length, 1);
	assert.match(sources[0].content, /^<section class="home-intro">/);
	submit();
	assert.equal(sources.length, 1);
	assert.match(root.querySelector('[role="alert"]').textContent, /already in use/);
});
