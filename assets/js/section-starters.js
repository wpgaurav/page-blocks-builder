/* Plain HTML and CSS starters shared by both Page Blocks workspaces. */
(function (root, factory) {
	'use strict';
	if (typeof module === 'object' && module.exports) module.exports = factory();
	else root.gtPbSectionStarters = factory(root.wp && root.wp.i18n);
})(typeof window === 'undefined' ? this : window, function (i18n) {
	'use strict';

	var __ = function (value) { return i18n ? i18n.__(value, 'page-blocks-builder') : value; };
	var token = '__PBB_SECTION_CLASS__';
	var pickerCount = 0;
	var classPattern = /^[a-z][a-z0-9_-]{0,63}$/i;
	var base = '.' + token + '{padding-block:clamp(2rem,5vw,4rem);padding-inline:clamp(1rem,3vw,2rem);color:inherit;font:inherit;}\n' +
		'.' + token + ' > [data-pbb-part="inner"]{max-width:72rem;margin-inline:auto;min-width:0;}\n' +
		'.' + token + ' :where(h2,h3,p,ul,ol,dl,figure,table){margin-block:0;}\n' +
		'.' + token + ' :where(h2,h3,p,li,dd,th,td){overflow-wrap:anywhere;}\n' +
		'.' + token + ' :where(a){color:inherit;}\n';

	function define(id, name, description, html, css) {
		return {
			id: id, name: name, description: description,
			content: '<section class="' + token + '">\n  <div data-pbb-part="inner">\n' + html + '\n  </div>\n</section>',
			css: base + css.split('ROOT').join('.' + token)
		};
	}

	var catalog = [
		define('intro', __('Introduction'), __('A heading, short introduction, and optional action.'),
			'    <h2>Introduce this page</h2>\n    <p>Tell readers what they can find here and why it matters.</p>\n    <p><a href="#next-section">Learn more</a></p>',
			'ROOT > [data-pbb-part="inner"]{display:grid;gap:1rem;justify-items:start;}\nROOT > [data-pbb-part="inner"] > p{max-width:60ch;}'),
		define('split', __('Two columns'), __('A simple split for two related ideas.'),
			'    <div>\n      <h2>Start with the main idea</h2>\n      <p>Put the essential information in the first column.</p>\n    </div>\n    <div>\n      <h3>Add the details</h3>\n      <p>Use this column for context, examples, or the next step.</p>\n    </div>',
			'ROOT > [data-pbb-part="inner"]{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr));gap:clamp(1rem,4vw,3rem);align-items:start;}\n' +
			'ROOT > [data-pbb-part="inner"] > div{display:grid;gap:.75rem;min-width:0;}'),
		define('features', __('Feature grid'), __('A responsive grid for related features or benefits.'),
			'    <h2>What you get</h2>\n    <ul data-pbb-part="grid" role="list">\n      <li><h3>First feature</h3><p>Explain what it helps readers do.</p></li>\n      <li><h3>Second feature</h3><p>Explain what it helps readers do.</p></li>\n      <li><h3>Third feature</h3><p>Explain what it helps readers do.</p></li>\n    </ul>',
			'ROOT > [data-pbb-part="inner"]{display:grid;gap:1.25rem;}\nROOT [data-pbb-part="grid"]{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:1.25rem;padding:0;list-style:none;}\n' +
			'ROOT [data-pbb-part="grid"] > li{display:grid;align-content:start;gap:.65rem;padding:1rem;border:1px solid color-mix(in srgb,currentColor 20%,transparent);min-width:0;}'),
		define('steps', __('Steps'), __('An ordered list for a process or setup guide.'),
			'    <h2>How it works</h2>\n    <ol>\n      <li><h3>Get ready</h3><p>Say what readers need before they begin.</p></li>\n      <li><h3>Take the first action</h3><p>Describe the action they need to complete.</p></li>\n      <li><h3>Check the result</h3><p>Explain how they can tell it worked.</p></li>\n    </ol>',
			'ROOT > [data-pbb-part="inner"]{display:grid;gap:1.25rem;}\nROOT ol{display:grid;gap:1.25rem;padding-inline-start:1.5rem;max-width:65ch;}\nROOT li > p{margin-block-start:.4rem;}'),
		define('faq', __('Frequently asked questions'), __('Expandable answers using native details and summary elements.'),
			'    <h2>Frequently asked questions</h2>\n    <div data-pbb-part="questions">\n      <details><summary>What should readers know first?</summary><p>Add a concise answer here.</p></details>\n      <details><summary>What do readers need to prepare?</summary><p>List the key requirements or resources.</p></details>\n      <details><summary>Where can readers get help?</summary><p>Point them to a support page or contact method.</p></details>\n    </div>',
			'ROOT > [data-pbb-part="inner"]{display:grid;gap:1.25rem;}\nROOT [data-pbb-part="questions"]{max-width:72ch;}\nROOT details{padding-block:.85rem;border-block-end:1px solid color-mix(in srgb,currentColor 20%,transparent);}\n' +
			'ROOT summary{cursor:pointer;font-weight:600;}\nROOT details > p{margin-block-start:.75rem;}'),
		define('cta', __('Call to action'), __('A short message and one clear next step.'),
			'    <div>\n      <h2>What should readers do next?</h2>\n      <p>Explain what happens when they take the next step.</p>\n    </div>\n    <a data-pbb-part="action" href="#next-section">Take the next step</a>',
			'ROOT > [data-pbb-part="inner"]{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:1rem 2rem;}\nROOT > [data-pbb-part="inner"] > div{flex:1 1 18rem;min-width:0;}\n' +
			'ROOT h2 + p{margin-block-start:.65rem;}\nROOT [data-pbb-part="action"]{display:inline-flex;justify-content:center;padding:.65em 1em;border:1px solid currentColor;text-decoration:none;}\nROOT [data-pbb-part="action"]:is(:hover,:focus-visible){text-decoration:underline;}'),
		define('comparison', __('Comparison table'), __('A table with row headings and a scrollable area on small screens.'),
			'    <h2>Compare your options</h2>\n    <div data-pbb-part="table-scroll" role="region" aria-label="Comparison table" tabindex="0">\n      <table>\n        <caption>Options at a glance</caption>\n        <thead><tr><th scope="col">Criteria</th><th scope="col">Option A</th><th scope="col">Option B</th></tr></thead>\n        <tbody>\n          <tr><th scope="row">Best for</th><td>Describe the audience</td><td>Describe the audience</td></tr>\n          <tr><th scope="row">Includes</th><td>List the essentials</td><td>List the essentials</td></tr>\n        </tbody>\n      </table>\n    </div>',
			'ROOT > [data-pbb-part="inner"]{display:grid;gap:1.25rem;}\nROOT [data-pbb-part="table-scroll"]{overflow-x:auto;}\nROOT table{width:100%;min-width:30rem;border-collapse:collapse;}\n' +
			'ROOT caption{text-align:start;margin-block-end:.5rem;}\nROOT :where(th,td){padding:.65rem .75rem;text-align:start;border-block-end:1px solid color-mix(in srgb,currentColor 20%,transparent);}')
	];

	function unused(name, sources, doc, known) {
		var occupied = new Set(Array.isArray(known) ? known : []);
		var template = doc.createElement('template');
		sources.forEach(function (item) {
			var direct = item.className || '';
			direct.split(/\s+/).forEach(function (value) { occupied.add(value); });
			template.innerHTML = [item.content, item.serialized, item.rendered].filter(Boolean).join('\n');
			template.content.querySelectorAll('[class]').forEach(function (node) {
				node.classList.forEach(function (value) { occupied.add(value); });
			});
			var selectors = String(item.css || '').matchAll(/\.([a-z][a-z0-9_-]*)/gi);
			for (var match of selectors) occupied.add(match[1]);
		});
		return !occupied.has(name);
	}

	function validate(value, sources, doc, known) {
		if (!value) return __('Enter a section class.');
		if (!classPattern.test(value)) return __('Start with a letter and use up to 64 letters, numbers, hyphens, or underscores. Leave out the dot.');
		if (!unused(value, sources, doc, known)) return __('This class is already in use. Choose a different class for the starter.');
		return '';
	}

	function build(id, name) {
		var item = catalog.find(function (entry) { return entry.id === id; });
		if (!item || !classPattern.test(name)) return null;
		return { name: item.name, content: item.content.split(token).join(name), css: item.css.split(token).join(name) };
	}

	function attribute(value) {
		return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
	}

	function mount(container, options) {
		var doc = container.ownerDocument;
		var active = catalog[0];
		var buttons = new Map();
		container.classList.add('gt-pbb-starter-picker');
		container.innerHTML = '<div class="gt-pbb-starter-list"></div><div class="gt-pbb-starter-detail">' +
			'<h3></h3><p class="gt-pbb-starter-description"></p>' +
			// Same origin for the site's stylesheets and fonts only: without
			// allow-scripts nothing in the preview can run.
			'<iframe sandbox="allow-same-origin" tabindex="-1" referrerpolicy="no-referrer"></iframe>' +
			'<form novalidate><label><span></span><input type="text" name="section-class" required maxlength="64" autocomplete="off" spellcheck="false"></label>' +
			'<button type="submit" class="gt-pbb-starter-submit"></button><p class="gt-pbb-starter-error" role="alert"></p></form></div>';
		var list = container.querySelector('.gt-pbb-starter-list');
		var form = container.querySelector('form');
		var input = form.elements.namedItem('section-class');
		var error = form.querySelector('[role="alert"]');
		var frame = container.querySelector('iframe');
		frame.title = __('Starter section preview');
		// The canvas's own stylesheets, when the builder passes them, so a
		// starter previews in the theme's type and colors.
		var themeStyles = (Array.isArray(options.styleUrls) ? options.styleUrls : []).filter(function (url) { return typeof url === 'string' && url; }).map(function (url) {
			return '<link rel="stylesheet" href="' + attribute(url) + '">';
		}).join('') + (Array.isArray(options.inlineStyles) ? options.inlineStyles : []).map(function (css) {
			return '<style>' + String(css).replace(/<\/style/gi, '<\\/style') + '</style>';
		}).join('');
		var bodyClasses = (Array.isArray(options.bodyClasses) ? options.bodyClasses : []).join(' ');
		error.id = 'pbb-starter-error-' + ++pickerCount;
		input.setAttribute('aria-describedby', error.id);
		form.querySelector('label span').textContent = __('Section class');
		form.querySelector('button').textContent = __('Insert starter');

		function select(item) {
			active = item;
			buttons.forEach(function (button, id) { button.setAttribute('aria-pressed', String(id === item.id)); });
			container.querySelector('h3').textContent = item.name;
			container.querySelector('.gt-pbb-starter-description').textContent = item.description;
			input.placeholder = 'pbb-' + item.id;
			error.textContent = '';
			input.removeAttribute('aria-invalid');
			var preview = build(item.id, 'pbb-starter-preview');
			frame.srcdoc = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
				'<meta http-equiv="Content-Security-Policy" content="script-src \'none\'">' + themeStyles +
				'<style>body{margin:0;' + (themeStyles ? '' : 'color:#1d2327;background:#fff;font:16px/1.5 system-ui,sans-serif') + '}' + preview.css +
				'</style></head><body class="' + attribute(bodyClasses) + '">' + preview.content + '</body></html>';
		}

		catalog.forEach(function (item) {
			var button = doc.createElement('button');
			button.type = 'button';
			button.className = 'gt-pbb-starter-option';
			button.textContent = item.name;
			button.addEventListener('click', function () { select(item); });
			buttons.set(item.id, button);
			list.append(button);
		});
		select(active);

		input.addEventListener('input', function () {
			input.removeAttribute('aria-invalid');
			error.textContent = '';
		});

		form.addEventListener('submit', function (event) {
			event.preventDefault();
			var value = input.value.trim();
			var message = validate(value, options.getSources(), doc, options.knownClasses);
			if (message) {
				error.textContent = message;
				input.setAttribute('aria-invalid', 'true');
				input.focus();
				return;
			}
			try {
				options.onInsert(build(active.id, value));
			} catch (problem) {
				error.textContent = problem.message || __('The starter could not be inserted.');
			}
		});
	}

	return { catalog: catalog, build: build, validate: validate, mount: mount };
});
