(function (wp, settings) {
	'use strict';
	if (!settings || !wp || !wp.hooks || !wp.compose) return;

	var config = settings.design;
	var el = wp.element.createElement;
	var useState = wp.element.useState;
	var useEffect = wp.element.useEffect;
	var useMemo = wp.element.useMemo;
	var __ = function (value) { return wp.i18n.__(value, 'page-blocks-builder'); };
	var Text = wp.components.TextControl;
	var Select = wp.components.SelectControl;
	var Button = wp.components.Button;
	var classPath = '/pbb/v1/design-classes';
	var instancePattern = /^pbb-design-[a-f0-9]{32}$/;
	var classPattern = /^pbb-class-[a-z0-9-]+$/;
	var deviceLabels = { desktop: __('Desktop'), tablet: __('Tablet'), mobile: __('Mobile') };
	var stateLabels = { base: __('Default'), hover: __('Hover'), focus: __('Keyboard focus') };
	var groups = {
		layout: {
			label: __('Layout'),
			properties: {
				display: __('Display'), 'flex-direction': __('Direction'), 'flex-wrap': __('Wrap'),
				'justify-content': __('Main-axis alignment'), 'align-items': __('Cross-axis alignment'),
				'gap': __('Gap'), 'grid-template-columns': __('Grid columns'), 'grid-column': __('Grid column'),
				'grid-row': __('Grid row'), width: __('Width'), 'max-width': __('Maximum width'), 'min-height': __('Minimum height')
			}
		},
		spacing: { label: __('Spacing'), properties: { padding: __('Padding'), margin: __('Margin') } },
		typography: {
			label: __('Typography'),
			properties: {
				'font-size': __('Font size'), 'font-weight': __('Font weight'), 'line-height': __('Line height'),
				'text-align': __('Text alignment'), color: __('Text color')
			}
		},
		appearance: {
			label: __('Appearance'),
			properties: {
				'background-color': __('Background color'), border: __('Border'),
				'border-radius': __('Corner radius'), 'box-shadow': __('Shadow')
			}
		}
	};
	var choices = {
		display: ['block', 'flex', 'grid', 'inline-flex', 'inline-grid'],
		'flex-direction': ['row', 'column', 'row-reverse', 'column-reverse'],
		'flex-wrap': ['wrap', 'nowrap'],
		'justify-content': ['start', 'center', 'end', 'space-between', 'space-around', 'space-evenly'],
		'align-items': ['start', 'center', 'end', 'stretch', 'baseline'],
		'text-align': ['start', 'center', 'end', 'left', 'right', 'justify']
	};
	var classRows = [];
	var request = null;

	function readClasses() {
		if (!request) {
			request = wp.apiFetch({ path: classPath }).then(function (records) {
				classRows = records;
				return records;
			}).catch(function (error) {
				request = null;
				throw error;
			});
		}
		return request;
	}

	function useClasses() {
		var rows = useState(classRows);
		var error = useState('');
		useEffect(function () {
			var alive = true;
			function load() {
				readClasses().then(function (records) {
					if (alive) { rows[1](records); error[1](''); }
				}).catch(function (problem) {
					if (alive) error[1](problem.message);
				});
			}
			load();
			window.addEventListener('pbb-design-classes', load);
			return function () { alive = false; window.removeEventListener('pbb-design-classes', load); };
		}, []);
		return { rows: rows[0], error: error[0] };
	}

	function classes(attributes) {
		return (attributes.className || '').split(/\s+/).filter(Boolean);
	}

	function valid(property, value) {
		return config.properties.indexOf(property) !== -1 && typeof value === 'string' && value.length <= 180 &&
			!/[;{}<>@\\]|\/\*|url\s*\(|!important/i.test(value) &&
			(value === '' || (window.CSS && window.CSS.supports(property, value)));
	}

	function compile(selector, rules, instance) {
		return Object.keys(config.breakpoints).map(function (device) {
			var states = rules[device] || {};
			var css = Object.keys(config.states).map(function (state) {
				var properties = states[state] || {};
				var css = config.properties.filter(function (p) { return properties[p] && valid(p, properties[p]); })
					.map(function (p) { return p + ':' + properties[p] + (instance || device !== 'desktop' ? '!important' : '') + ';'; })
					.join('');
				return css ? selector + config.states[state] + '{' + css + '}' : '';
			}).join('');
			var width = config.breakpoints[device];
			return css && width ? '@media(max-width:' + width + 'px){' + css + '}' : css;
		}).join('');
	}

	function canvasCss(blocks, records) {
		var styles = new Map();
		var placements = [];
		var bySlug = new Map(records.map(function (item) { return ['pbb-class-' + item.slug, item.rules]; }));
		function collect(tree) {
			tree.forEach(function (block) {
				if (block.name === settings.blockNames[0] && block.attributes.name === 'Page Blocks canvas styles') {
					var placement = window.gtPbEditorPlacement.savedLayout(block.attributes.css);
					if (placement) placements.push(placement);
				}
				classes(block.attributes).forEach(function (name) {
					if (styles.has(name)) return;
					if (classPattern.test(name) && bySlug.has(name)) {
						styles.set(name, compile('.editor-styles-wrapper .' + name, bySlug.get(name)));
					}
					if (instancePattern.test(name) && block.attributes.pbbDesign) {
						styles.set(name, compile('.editor-styles-wrapper .' + name + '.' + name, block.attributes.pbbDesign, true));
					}
				});
				collect(block.innerBlocks || []);
			});
		}
		collect(blocks);
		return placements.join('') + Array.from(styles.keys()).sort().map(function (name) { return styles.get(name); }).join('');
	}

	function EditorStyles() {
		var blocks = wp.data.useSelect(function (select) { return select('core/block-editor').getBlocks(); }, []);
		var registry = useClasses();
		var css = useMemo(function () { return canvasCss(blocks, registry.rows); }, [blocks, registry.rows]);
		useEffect(function () {
			if (!css) return;
			var frame = null;
			var node = null;
			function write() {
				var doc = frame ? frame.contentDocument : document;
				if (!doc || !doc.head) return;
				if (node) node.remove();
				node = doc.createElement('style');
				node.dataset.pbbEditorDesign = '';
				node.textContent = css;
				doc.head.appendChild(node);
			}
			function sync() {
				var next = document.querySelector('iframe[name="editor-canvas"]');
				if (next === frame && node) return;
				if (frame) frame.removeEventListener('load', write);
				frame = next;
				if (frame) frame.addEventListener('load', write);
				write();
			}
			sync();
			var observer = new MutationObserver(sync);
			observer.observe(document.body, { childList: true, subtree: true });
			return function () {
				observer.disconnect();
				if (frame) frame.removeEventListener('load', write);
				if (node) node.remove();
			};
		}, [css]);
		return null;
	}

	function changeRule(rules, device, state, property, value) {
		var next = Object.assign({}, rules);
		var media = Object.assign({}, next[device]);
		var declarations = Object.assign({}, media[state]);
		if (value) declarations[property] = value;
		else delete declarations[property];
		if (Object.keys(declarations).length) media[state] = declarations;
		else delete media[state];
		if (Object.keys(media).length) next[device] = media;
		else delete next[device];
		return next;
	}

	function Field(props) {
		var field = useState(props.value);
		var error = useState('');
		useEffect(function () { field[1](props.value); error[1](''); }, [props.value]);
		function save(value) {
			value = value.trim();
			if (!valid(props.property, value)) {
				error[1](__('Enter a valid CSS value for this property.'));
				return;
			}
			error[1]('');
			if (value !== props.value) props.onChange(value);
		}
		var options = choices[props.property];
		return el('div', { className: 'gt-pbb-design-field' },
			options ? el(Select, {
				label: props.label, value: props.value,
				options: [{ value: '', label: __('Inherit') }].concat(options.map(function (item) { return { value: item, label: item }; })),
				onChange: save
			}) : el(Text, {
				label: props.label, value: field[0],
				placeholder: props.inherited || __('Inherit'), onChange: field[1], onBlur: function () { save(field[0]); },
				onKeyDown: function (event) {
					if (event.key === 'Enter') { event.preventDefault(); save(field[0]); }
					if (event.key === 'Escape') { field[1](props.value); error[1](''); }
				}
			}),
			error[0] && el('p', { role: 'alert' }, error[0]),
			props.value && el(Button, { variant: 'tertiary', onClick: function () { save(''); }, label: __('Reset ') + props.label }, __('Reset'))
		);
	}

	function viewport(key) {
		var size = key.charAt(0).toUpperCase() + key.slice(1);
		var editor = wp.data.dispatch('core/editor');
		if (editor.setDeviceType) { editor.setDeviceType(size); return; }
		var editPost = wp.data.dispatch('core/edit-post');
		if (editPost && editPost.__experimentalSetPreviewDeviceType) editPost.__experimentalSetPreviewDeviceType(size);
	}

	function Controls(props) {
		var registry = useClasses();
		var attrs = props.attributes;
		var localDevice = useState('desktop');
		var device = props.device || localDevice[0];
		var state = useState('base');
		var group = useState(function () {
			return props.inWorkspace && ['core/heading', 'core/paragraph', 'core/list-item', 'core/button'].includes(props.name) ? 'typography' : 'layout';
		});
		var classSlug = useState('');
		var classSearch = useState('');
		var draft = useState(null);
		var message = useState('');
		var busy = useState(false);
		var tokens = classes(attrs);
		var assigned = registry.rows.filter(function (row) { return tokens.indexOf('pbb-class-' + row.slug) !== -1; });
		var palette = wp.data.useSelect(function (select) { return select('core/block-editor').getSettings().colors || []; }, []);
		var breadcrumbs = wp.data.useSelect(function (select) {
			var editor = select('core/block-editor');
			return editor.getBlockParents(props.clientId).map(function (id) { return editor.getBlock(id); }).filter(Boolean);
		}, [props.clientId]);
		var editable = wp.data.useSelect(function (select) {
			var editor = select('core/block-editor');
			return !editor.getBlockEditingMode || editor.getBlockEditingMode(props.clientId) === 'default';
		}, [props.clientId]);
		var rules = draft[0] ? draft[0].rules : attrs.pbbDesign || {};
		var values = (rules[device] || {})[state[0]] || {};
		var base = (rules.desktop || {})[state[0]] || {};
		var tablet = (rules.tablet || {})[state[0]] || {};

		function update(property, value) {
			var next = changeRule(rules, device, state[0], property, value);
			if (draft[0]) {
				draft[1](Object.assign({}, draft[0], { rules: next }));
				return;
			}
			var names = tokens.filter(function (token) { return !instancePattern.test(token); });
			if (Object.keys(next).length) names.push('pbb-design-' + props.clientId.replace(/-/g, ''));
			props.setAttributes({ className: names.join(' ') || undefined, pbbDesign: Object.keys(next).length ? next : undefined });
		}

		function assign(slug, add) {
			var token = 'pbb-class-' + slug;
			var names = tokens.filter(function (item) { return item !== token; });
			if (add) names.push(token);
			props.setAttributes({ className: names.join(' ') || undefined });
		}

		function saveClass() {
			busy[1](true);
			message[1]('');
			wp.apiFetch({ path: classPath, method: 'POST', data: draft[0] }).then(function (saved) {
				classRows = classRows.filter(function (record) { return record.id !== saved.id; }).concat(saved);
				request = Promise.resolve(classRows);
				window.dispatchEvent(new CustomEvent('pbb-design-classes'));
				draft[1](saved);
				message[1](__('Shared class saved.'));
			}).catch(function (error) {
				message[1](error.message || __('The shared class could not be saved.'));
			}).finally(function () { busy[1](false); });
		}

		function toCode() {
			var editor = wp.data.select('core/block-editor');
			var block = editor.getBlock(props.clientId);
			if (!block || !editor.canInsertBlockType(settings.blockNames[0], editor.getBlockRootClientId(props.clientId)) ||
				(editor.canRemoveBlock && !editor.canRemoveBlock(props.clientId))) return;
			try {
				var source = window.gtPbCanvasConversion.visualToCode(wp.blocks, wp.blocks.serialize([block]), document);
				source.name = (attrs.metadata && attrs.metadata.name) || __('Converted visual section');
				wp.data.dispatch('core/block-editor').replaceBlocks(props.clientId, wp.blocks.createBlock(settings.blockNames[0], source));
			} catch (error) {
				message[1](error.message);
			}
		}

		var target = draft[0] ? draft[0].slug || '__new' : '';
		if (!editable) return null;
		var needle = classSearch[0].trim().toLowerCase();
		var classOptions = [{ label: __('Choose a class'), value: '' }].concat(registry.rows.filter(function (row) {
			return row.slug === classSlug[0] || row.title.toLowerCase().includes(needle) || row.slug.includes(needle);
		}).map(function (row) {
			return { label: row.title, value: row.slug };
		}));
		return el(wp.element.Fragment, {},
			!props.inWorkspace && breadcrumbs.length > 0 && el('nav', { 'aria-label': __('Block ancestors'), className: 'gt-pbb-design-ancestors' },
				breadcrumbs.map(function (parent) {
					return el(Button, {
						key: parent.clientId, variant: 'link',
						onClick: function () { wp.data.dispatch('core/block-editor').selectBlock(parent.clientId); }
					}, (parent.attributes.metadata && parent.attributes.metadata.name) || wp.blocks.getBlockType(parent.name)?.title || parent.name);
				})
			),
			el(Select, {
				label: __('Style target'), value: target,
				options: [{ label: __('This block'), value: '' }].concat(config.canManage ? [
					{ label: __('New shared class'), value: '__new' },
					...registry.rows.map(function (row) { return { label: row.title, value: row.slug }; })
				] : []),
				onChange: function (value) {
					message[1]('');
					draft[1](value === '__new' ? { title: '', rules: {} } : registry.rows.find(function (row) { return row.slug === value; }) || null);
				}
			}),
			draft[0] && el(Text, {
				label: __('Shared class name'), value: draft[0].title,
				onChange: function (title) { draft[1](Object.assign({}, draft[0], { title: title })); }
			}),
			el(Select, {
				label: __('Breakpoint'), value: device,
				options: Object.keys(deviceLabels).map(function (key) {
					return { label: deviceLabels[key] + (config.breakpoints[key] ? ' ≤ ' + config.breakpoints[key] + ' px' : ''), value: key };
				}),
				onChange: function (key) {
					if (props.onViewport) props.onViewport(key);
					else { localDevice[1](key); viewport(key); }
				}
			}),
			el(Select, {
				label: __('State'), value: state[0],
				options: Object.keys(stateLabels).map(function (key) { return { label: stateLabels[key], value: key }; }),
				onChange: state[1]
			}),
			props.inWorkspace ? el('div', { className: 'gt-pbb-design-properties', role: 'group', 'aria-label': __('Properties') },
				Object.keys(groups).map(function (key) {
					return el(Button, {
						key: key, variant: 'tertiary', 'aria-pressed': group[0] === key,
						onClick: function () { group[1](key); }
					}, groups[key].label);
				})
			) : el(Select, {
				label: __('Properties'), value: group[0],
				options: Object.keys(groups).map(function (key) { return { label: groups[key].label, value: key }; }),
				onChange: group[1]
			}),
			Object.keys(groups[group[0]].properties).map(function (property) {
				return el(Field, {
					key: target + ':' + device + ':' + state[0] + ':' + property,
					property: property, label: groups[group[0]].properties[property], value: values[property] || '',
					inherited: device === 'mobile' ? tablet[property] || base[property] : device === 'tablet' ? base[property] : '',
					onChange: function (value) { update(property, value); }
				});
			}),
			palette.length > 0 && (group[0] === 'appearance' || group[0] === 'typography') && el(Select, {
				label: __('Theme color'), value: '',
				options: [{ label: __('Choose a color'), value: '' }].concat(palette.filter(function (color) {
					return /^[a-z0-9-]+$/i.test(color.slug);
				}).map(function (color) { return { label: color.name, value: color.slug }; })),
				onChange: function (slug) { if (slug) update(group[0] === 'appearance' ? 'background-color' : 'color', 'var(--wp--preset--color--' + slug + ')'); }
			}),
			draft[0] && el(Button, { variant: 'primary', isBusy: busy[0], disabled: busy[0] || !draft[0].title.trim(), onClick: saveClass }, __('Save shared class')),
			el('hr'),
			registry.rows.length > 5 && el(wp.components.SearchControl, {
				label: __('Search shared classes'), value: classSearch[0], onChange: classSearch[1]
			}),
			el(Select, { label: __('Apply a shared class'), value: classSlug[0], onChange: classSlug[1], options: classOptions }),
			el(Button, { variant: 'secondary', disabled: !classSlug[0], onClick: function () { assign(classSlug[0], true); } }, __('Apply class')),
			assigned.map(function (row) {
				return el('div', { key: row.id, className: 'gt-pbb-design-class' },
					el('code', {}, 'pbb-class-' + row.slug),
					el(Button, { variant: 'tertiary', onClick: function () { assign(row.slug, false); } }, __('Remove'))
				);
			}),
			el(Button, { variant: 'secondary', onClick: toCode }, __('Convert block to code')),
			(registry.error || message[0]) && el('p', { role: 'status' }, registry.error || message[0])
		);
	}

	var withDesign = wp.compose.createHigherOrderComponent(function (BlockEdit) {
		return function (props) {
			return el(wp.element.Fragment, {}, el(BlockEdit, props),
				props.isSelected && config.blocks.indexOf(props.name) !== -1 &&
					el(wp.blockEditor.InspectorControls, {},
						el(wp.components.PanelBody, { title: __('Page Blocks design'), initialOpen: false }, el(Controls, Object.assign({ key: props.clientId }, props)))
					)
			);
		};
	}, 'withPageBlocksDesign');

	wp.hooks.addFilter('editor.BlockEdit', 'page-blocks-builder/design', withDesign);
	wp.plugins.registerPlugin('gt-pb-editor-design', { render: EditorStyles });
	window.gtPbEditorDesign = { Controls: Controls };
})(window.wp, window.gtPbEditorWorkspace);
