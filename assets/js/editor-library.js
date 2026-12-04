(function (wp, settings) {
	'use strict';
	if (!wp || !settings) return;

	var el = wp.element.createElement;
	var useState = wp.element.useState;
	var useEffect = wp.element.useEffect;
	var __ = function (value) { return wp.i18n.__(value, 'page-blocks-builder'); };
	var Button = wp.components.Button;

	function requestList(search, page) {
		return wp.apiFetch({
			path: '/pbb/v1/blocks?status=publish&context=summary&per_page=12&page=' + page + '&search=' + encodeURIComponent(search),
			parse: false
		}).then(function (response) {
			return response.json().then(function (rows) {
				return { rows: rows, total: Number(response.headers.get('X-WP-TotalPages') || 1) };
			});
		});
	}

	function Library(props) {
		var search = useState('');
		var page = useState(1);
		var result = useState(null);
		var selection = useState(null);
		var rendered = useState(null);
		var conditions = useState(false);
		var error = useState('');
		var busy = useState(false);

		useEffect(function () {
			var active = true;
			var timer = setTimeout(function () {
				requestList(search[0], page[0]).then(function (data) {
					if (active) { result[1](data); error[1](''); }
				}).catch(function (problem) { if (active) error[1](problem.message); });
			}, 250);
			return function () { active = false; clearTimeout(timer); };
		}, [search[0], page[0]]);

		useEffect(function () {
			if (!selection[0]) return;
			var active = true;
			wp.apiFetch({ path: '/pbb/v1/blocks/' + selection[0].id + '/render' }).then(function (data) {
				if (!active) return;
				var base = settings.permalink.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
				rendered[1]('<!doctype html><html><head><meta charset="utf-8"><base href="' + base +
					'"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>' + data.html + '</body></html>');
			}).catch(function (problem) { if (active) error[1](problem.message); });
			return function () { active = false; };
		}, [selection[0]]);

		function select(row) {
			rendered[1](null);
			conditions[1](false);
			error[1]('');
			selection[1](row);
		}

		function insert(linked) {
			if (busy[0]) return;
			var row = selection[0];
			var data = linked ? Promise.resolve(row) : wp.apiFetch({ path: '/pbb/v1/blocks/' + row.id });
			busy[1](true);
			data.then(function (item) {
				if (item.status !== 'publish' || (!linked && item.php_exec)) {
					throw new Error(__('This section must be inserted as a library link.'));
				}
				var attrs = linked ? {
					name: item.title, blockId: item.id, blockSlug: item.slug, respectConditions: conditions[0]
				} : {
					name: item.title, content: item.content, css: item.css, js: item.js,
					jsLocation: item.js_location, format: item.format, output: item.output
				};
				props.onInsert(wp.blocks.createBlock(settings.blockNames[0], attrs));
			}).catch(function (problem) { error[1](problem.message); }).finally(function () { busy[1](false); });
		}

		var row = selection[0];
		return el('div', { className: 'gt-pbb-library' },
			el('div', {},
				el(wp.components.SearchControl, {
					label: __('Search Page Blocks library'),
					value: search[0],
					onChange: function (value) { search[1](value); page[1](1); result[1](null); select(null); }
				}),
				result[0] ? el(wp.element.Fragment, {},
					!result[0].rows.length && el('p', {}, __('No published sections match.')),
					el('ul', {}, result[0].rows.map(function (item) {
						return el('li', { key: item.id },
							el(Button, { variant: row && row.id === item.id ? 'primary' : 'secondary', onClick: function () { select(item); } }, item.title));
					})),
					result[0].total > 1 && el('div', { className: 'gt-pbb-workspace-tools' },
						el(Button, { variant: 'secondary', disabled: page[0] <= 1, onClick: function () { select(null); page[1](page[0] - 1); } }, __('Previous')),
						el(Button, { variant: 'secondary', disabled: page[0] >= result[0].total, onClick: function () { select(null); page[1](page[0] + 1); } }, __('Next'))
					)
				) : !error[0] && el(wp.components.Spinner)
			),
			row && el('div', {},
				el('h3', {}, row.title),
				el('p', {}, wp.i18n.sprintf(__('Used on %d saved pages or posts.'), row.used_on)),
				rendered[0] ? el('iframe', { title: __('Library section preview'), sandbox: '', srcDoc: rendered[0] }) : el(wp.components.Spinner),
				el(wp.components.CheckboxControl, { label: __('Apply library display conditions'), checked: conditions[0], onChange: conditions[1] }),
				el('div', { className: 'gt-pbb-workspace-tools' },
					el(Button, { variant: 'primary', disabled: busy[0] || !props.canInsert, onClick: function () { insert(true); } }, __('Insert linked')),
					el(Button, { variant: 'secondary', disabled: busy[0] || !props.canInsert || row.php_exec, onClick: function () { insert(false); } }, __('Insert independent copy')),
					settings.libraryEditUrl && el(Button, { variant: 'link', href: settings.libraryEditUrl + row.id, target: '_blank', rel: 'noopener' }, __('Open library source'))
				)
			),
			error[0] && el('p', { role: 'alert' }, error[0])
		);
	}

	function Starters(props) {
		var picker = wp.element.useRef(null);
		var latest = wp.element.useRef(props);
		latest.current = props;
		useEffect(function () {
			var container = picker.current;
			window.gtPbSectionStarters.mount(container, {
				getSources: function () {
					var editor = wp.data.select('core/block-editor');
					var sources = [{ content: wp.data.select('core/editor').getEditedPostContent() }];
					function walk(blocks) {
						blocks.forEach(function (block) {
							sources.push(block.attributes);
							walk(block.innerBlocks || []);
						});
					}
					walk(editor.getBlocks());
					return sources;
				},
				knownClasses: window.mdPageBlockEditor && window.mdPageBlockEditor.classSuggestions,
				onInsert: function (attrs) { latest.current.onInsert(wp.blocks.createBlock(settings.blockNames[0], attrs)); }
			});
			return function () { container.replaceChildren(); };
		}, []);
		return el('div', { ref: picker });
	}

	function SectionLibrary(props) {
		var visited = wp.element.useRef({});
		var tab = props.tab;
		useEffect(function () { visited.current[tab] = true; }, [tab]);
		if (!window.gtPbSectionStarters) return el(Library, props);

		var entries = [
			{ name: 'library', label: __('Saved Sections'), icon: 'books', component: Library },
			{ name: 'starters', label: __('Starter Sections'), icon: 'layout', component: Starters }
		];
		var tabId = function (name) { return 'gt-pbb-library-tab-' + name; };
		var panelId = function (name) { return 'gt-pbb-library-panel-' + name; };
		return el('section', { className: 'gt-pbb-library-browser', 'aria-label': __('Section library') },
			el('div', { className: 'gt-pbb-library-tabs', role: 'tablist', 'aria-label': __('Section library') },
				entries.map(function (entry, index) {
					return el('button', {
						key: entry.name, id: tabId(entry.name), type: 'button', className: 'gt-pbb-library-tab',
						role: 'tab', 'aria-controls': panelId(entry.name), 'aria-selected': tab === entry.name,
						tabIndex: tab === entry.name ? 0 : -1,
						onClick: function () { props.onTabChange(entry.name); },
						onKeyDown: function (event) {
							if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
							event.preventDefault();
							var next = entries[event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1 : 1 - index];
							event.currentTarget.ownerDocument.getElementById(tabId(next.name)).focus();
							props.onTabChange(next.name);
						}
					}, el('span', { className: 'gt-pb-ui-icon', 'data-icon': entry.icon, 'aria-hidden': true }), entry.label);
				})
			),
			entries.map(function (entry) {
				return el('div', {
					key: entry.name, id: panelId(entry.name), className: 'gt-pbb-library-panel',
					role: 'tabpanel', 'aria-labelledby': tabId(entry.name), hidden: tab !== entry.name
				}, (tab === entry.name || visited.current[entry.name]) && el(entry.component, {
					onInsert: props.onInsert, canInsert: props.canInsert
				}));
			})
		);
	}

	function transferBlocks(text) {
		var data = JSON.parse(text);
		if (!data || data.version !== 1 || typeof data.content !== 'string' || !data.content.trim()) throw new Error(__('Choose a Page Blocks document export.'));
		var blocks = wp.blocks.parse(data.content);
		var origin = new URL(settings.permalink).origin;
		var elsewhere = data.origin && data.origin !== origin;
		var requiredLibrary = new Set();
		var requiredClasses = new Set();
		function visit(tree, callback) {
			tree.forEach(function (block) {
				callback(block);
				visit(block.innerBlocks || [], callback);
			});
		}
		visit(blocks, function (block) {
			if (!block.isValid || block.name === 'core/missing') throw new Error(__('Install the blocks used in this export before importing it.'));
			if (elsewhere && ['core/block', 'core/template-part'].includes(block.name)) {
				throw new Error(__('Move synced patterns and template parts with a WordPress export before transferring this document.'));
			}
			var attrs = block.attributes;
			(attrs.className || '').split(/\s+/).forEach(function (className) {
				if (/^pbb-class-[a-z0-9-]+$/.test(className)) requiredClasses.add(className.slice(10));
			});
			if (!settings.blockNames.includes(block.name)) return;
			if (attrs.phpExec) throw new Error(__('Review and move PHP sections through the existing library. This import contains executable PHP.'));
			if (attrs.blockId || attrs.blockSlug) {
				if (!attrs.blockSlug) throw new Error(__('Attach a library slug to the older linked block before exporting it.'));
				requiredLibrary.add(attrs.blockSlug);
			}
		});
		function findRecord(slug, isClass) {
			// Resolve an exact slug so a different site's numeric ID cannot silently relink.
			if (!isClass) return wp.apiFetch({ path: '/pbb/v1/blocks/by-slug/' + encodeURIComponent(slug) });
			return wp.apiFetch({ path: '/pbb/v1/design-classes?slug=' + encodeURIComponent(slug) }).then(function (rows) {
				if (!rows.length) throw new Error(__('A required shared class is missing. Import its WordPress class record before continuing.'));
				return rows[0];
			});
		}
		return Promise.all([
			Promise.all(Array.from(requiredLibrary).map(function (slug) { return findRecord(slug, false); })),
			Promise.all(Array.from(requiredClasses).map(function (slug) { return findRecord(slug, true); }))
		]).then(function (resources) {
			var bySlug = new Map(resources[0].map(function (row) { return [row.slug, row.id]; }));
			visit(blocks, function (block) {
				if (settings.blockNames.includes(block.name) && bySlug.has(block.attributes.blockSlug)) block.attributes.blockId = bySlug.get(block.attributes.blockSlug);
			});
			return blocks;
		});
	}

	function Transfer(props) {
		var error = useState('');
		var json = useState('');
		var busy = useState(false);
		function download() {
			var url = URL.createObjectURL(new Blob([JSON.stringify({
				version: 1,
				origin: new URL(settings.permalink).origin,
				content: props.content
			}, null, 2)], { type: 'application/json' }));
			var link = document.createElement('a');
			link.download = 'page-blocks-document.json';
			link.href = url;
			link.click();
			setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
		}
		function append() {
			try {
				if (json[0].length > 2 * 1024 * 1024) throw new Error(__('Choose a Page Blocks document smaller than 2 MB.'));
				busy[1](true);
				error[1]('');
				transferBlocks(json[0]).then(props.onImport).catch(function (problem) { error[1](problem.message); })
					.finally(function () { busy[1](false); });
			} catch (problem) {
				busy[1](false);
				error[1](problem.message);
			}
		}
		return el('div', { className: 'gt-pbb-transfer' },
			el(Button, { variant: 'secondary', onClick: download }, __('Download document')),
			el('label', {}, __('Open a Page Blocks document'),
				el('input', {
					type: 'file', accept: '.json,application/json',
					onChange: function (event) {
						var file = event.target.files[0];
						if (!file) return;
						if (file.size > 2 * 1024 * 1024) { error[1](__('Choose a Page Blocks document smaller than 2 MB.')); return; }
						file.text().then(json[1]).catch(function (problem) { error[1](problem.message); });
					}
				})
			),
			el(Button, { variant: 'primary', disabled: !json[0] || busy[0], onClick: append }, __('Insert imported blocks')),
			error[0] && el('p', { role: 'alert' }, error[0])
		);
	}

	window.gtPbEditorLibrary = { SectionLibrary: SectionLibrary, Transfer: Transfer };
})(window.wp, window.gtPbEditorWorkspace);
