(function (wp, config) {
	'use strict';

	var el = wp.element.createElement;
	var useEffect = wp.element.useEffect;
	var useLayoutEffect = wp.element.useLayoutEffect;
	var useRef = wp.element.useRef;
	var useState = wp.element.useState;
	var __ = function (value) { return wp.i18n.__(value, 'page-blocks-builder'); };
	var Button = wp.components.Button;
	var sourcePreview = window.gtPbEditorSourcePreview;
	var placement = window.gtPbEditorPlacement;
	function icon(name) {
		return el('span', { className: 'gt-pb-ui-icon', 'data-icon': name, 'aria-hidden': true });
	}

	var Modal = wp.components.Modal;
	var PluginPostStatusInfo = (wp.editor && wp.editor.PluginPostStatusInfo) || (wp.editPost && wp.editPost.PluginPostStatusInfo);
	var fields = [
		{ type: 'html', key: 'content', label: 'HTML' },
		{ type: 'css', key: 'css', label: 'CSS' },
		{ type: 'js', key: 'js', label: 'JS' }
	];
	var devices = [
		{ label: __('Desktop'), width: '' },
		{ label: __('Tablet'), width: '768px' },
		{ label: __('Mobile'), width: '390px' }
	];

	if (!config || !PluginPostStatusInfo || !wp.plugins) return;

	var starter = {
		name: 'page-blocks-section',
		title: __('Page Blocks section'),
		description: __('A section with a heading and paragraph you can edit on the canvas.'),
		icon: 'layout',
		scope: ['inserter'],
		attributes: {
			tagName: 'section',
			layout: { type: 'constrained' },
			metadata: { name: __('Page Blocks section') }
		},
		innerBlocks: [
			['core/heading', { content: __('Section heading') }],
			['core/paragraph', { content: __('Write your section here.') }]
		]
	};
	wp.blocks.registerBlockVariation('core/group', starter);
	[
		{
			name: 'pbb-two-column-section', title: __('Two-column section'), icon: 'columns',
			innerBlocks: [['core/columns', {}, [
				['core/column', {}, [['core/heading', { content: __('First column') }], ['core/paragraph']]],
				['core/column', {}, [['core/heading', { content: __('Second column') }], ['core/paragraph']]]
			]]]
		},
		{
			name: 'pbb-call-to-action', title: __('Call to action'), icon: 'button',
			innerBlocks: [
				['core/heading', { content: __('Call to action') }],
				['core/paragraph'], ['core/buttons', {}, [['core/button', { text: __('Button text') }]]]
			]
		},
		{
			name: 'pbb-post-grid', title: __('Post grid'), icon: 'grid-view',
			innerBlocks: [['core/query', { query: { perPage: 6, postType: 'post', order: 'desc', orderBy: 'date', inherit: false } }, [
				['core/post-template', { layout: { type: 'grid', columnCount: 3 } }, [
					['core/post-title', { isLink: true }], ['core/post-excerpt']
				]]
			]]]
		}
	].forEach(function (item) {
		wp.blocks.registerBlockVariation('core/group', Object.assign({}, starter, item, {
			description: '', attributes: Object.assign({}, starter.attributes, { metadata: { name: item.title } })
		}));
	});

	function getSections(blocks, editor, sections) {
		blocks.forEach(function (block) {
			if (config.blockNames.indexOf(block.name) !== -1) {
				sections.push({
					id: block.clientId,
					attributes: block.attributes,
					disabled: editor.getBlockEditingMode && editor.getBlockEditingMode(block.clientId) !== 'default'
				});
			}
			getSections(block.innerBlocks || [], editor, sections);
		});
		return sections;
	}

	function getNativeNodes(blocks, editor, nodes) {
		blocks.forEach(function (block) {
			if (config.design.blocks.indexOf(block.name) !== -1) {
				nodes.push({
					id: block.clientId, name: block.name, attributes: block.attributes,
					disabled: editor.getBlockEditingMode && editor.getBlockEditingMode(block.clientId) !== 'default'
				});
			}
			getNativeNodes(block.innerBlocks || [], editor, nodes);
		});
		return nodes;
	}

	function layerName(block) {
		var attrs = block.attributes;
		var label = (attrs.metadata && attrs.metadata.name) || attrs.name;
		if (label) return label;
		var name = wp.blocks.getBlockType(block.name)?.title || block.name;
		if (['core/heading', 'core/paragraph', 'core/button', 'core/list-item'].includes(block.name) && wp.richText) {
			var value = attrs.content || attrs.text || '';
			var html = typeof value === 'string' ? value : value.toHTMLString ? value.toHTMLString() : '';
			var text = wp.richText.getTextContent(wp.richText.create({ html: html })).trim();
			if (text) return text.length > 52 ? text.slice(0, 49) + '…' : text;
		}
		return name;
	}

	function Layers(props) {
		var query = useState('');
		var collapsed = useState({});
		var filter = query[0].trim().toLowerCase();
		var moveable = wp.data.useSelect(function (select) {
			var editor = select('core/block-editor');
			var block = props.selected && editor.getBlock(props.selected);
			if (!block || !config.design.blocks.includes(block.name) || !editor.canMoveBlock?.(block.clientId)) return {};
			var root = editor.getBlockRootClientId(block.clientId);
			var order = editor.getBlockOrder(root);
			var index = order.indexOf(block.clientId);
			function nativeAt(position) {
				var sibling = editor.getBlock(order[position]);
				return sibling && config.design.blocks.includes(sibling.name);
			}
			return { root: root, up: nativeAt(index - 1), down: nativeAt(index + 1) };
		}, [props.selected]);

		function move(direction) {
			var editor = wp.data.dispatch('core/block-editor');
			if (direction === 'up' && moveable.up) editor.moveBlocksUp([props.selected], moveable.root);
			else if (direction === 'down' && moveable.down) editor.moveBlocksDown([props.selected], moveable.root);
		}
		function list(blocks, depth) {
			var rows = blocks.map(function (block) {
				var label = layerName(block);
				var match = !filter || label.toLowerCase().includes(filter);
				var children = block.innerBlocks || [];
				var open = !!filter || !collapsed[0][block.clientId];
				var nested = open && list(children, depth + 1);
				if (!match && !nested) return null;
				var selected = props.selected === block.clientId;
				return el('li', { key: block.clientId },
					el('div', { className: 'gt-pbb-layer-row' + (selected ? ' is-selected' : ''), style: { paddingInlineStart: 8 + depth * 14 } },
						children.length > 0 ? el(Button, {
							className: 'gt-pbb-layer-expand', icon: open ? 'arrow-down-alt2' : 'arrow-right-alt2',
							label: (open ? __('Collapse ') : __('Expand ')) + label, 'aria-expanded': open,
							disabled: !!filter,
							onClick: function () { collapsed[1](Object.assign({}, collapsed[0], { [block.clientId]: open })); }
						}) : el('span', { className: 'gt-pbb-layer-spacer' }),
						el('button', {
							type: 'button', className: 'gt-pbb-layer-name', title: label,
							'aria-current': selected ? 'true' : undefined,
							onClick: function () { props.onSelect(block.clientId); }
						}, label)
					),
					nested
				);
			}).filter(Boolean);
			return rows.length ? el('ul', {}, rows) : null;
		}
		return el('aside', { className: 'gt-pbb-workspace-layers', 'aria-label': __('Layers') },
			el('h2', { className: 'gt-pbb-panel-heading' }, icon('layout-sidebar'), __('Layers')),
			el(wp.components.SearchControl, {
				label: __('Find a layer'), placeholder: __('Find a layer'), value: query[0], onChange: query[1]
			}),
			(moveable.up || moveable.down) && el('div', { className: 'gt-pbb-layer-actions' },
				el(Button, { variant: 'tertiary', icon: 'arrow-up-alt2', label: __('Move layer up'), disabled: !moveable.up, onClick: function () { move('up'); } }),
				el(Button, { variant: 'tertiary', icon: 'arrow-down-alt2', label: __('Move layer down'), disabled: !moveable.down, onClick: function () { move('down'); } })
			),
			list(props.blocks, 0) || el('p', { className: 'gt-pbb-panel-empty' }, filter ? __('No matching layers.') : __('Add a block or section to get started.'))
		);
	}

	function escapeAttribute(value) {
		return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
	}

	function SourceEditor(props) {
		var textarea = useRef(null);
		var editor = useRef(null);
		var latest = useRef(props);
		latest.current = props;

		useLayoutEffect(function () {
			if (!wp.codeEditor || !config.codeEditor[props.field.type]) return;
			var instance = wp.codeEditor.initialize(textarea.current, config.codeEditor[props.field.type]);
			var cm = instance && instance.codemirror;
			if (!cm) return;
			editor.current = cm;
			var previousKeys = cm.getOption('extraKeys') || {};
			var history = wp.data.dispatch('core/editor');
			if (history.undo && history.redo) {
				cm.setOption('extraKeys', Object.assign({}, previousKeys, {
					'Cmd-Z': history.undo,
					'Ctrl-Z': history.undo,
					'Shift-Cmd-Z': history.redo,
					'Shift-Ctrl-Z': history.redo,
					'Ctrl-Y': history.redo
				}));
			}
			function changed(source, change) {
				if (change.origin !== 'setValue') latest.current.onChange(source.getValue());
			}
			cm.on('change', changed);
			var input = cm.getInputField();
			input.setAttribute('aria-label', props.field.label);
			cm.refresh();

			return function () {
				cm.off('change', changed);
				cm.toTextArea();
				editor.current = null;
			};
		}, []);

		useEffect(function () {
			var cm = editor.current;
			if (cm && cm.getValue() !== props.value) cm.setValue(props.value);
			if (!cm && textarea.current.value !== props.value) textarea.current.value = props.value;
		}, [props.value]);

		return el('div', { className: 'gt-pbb-source-editor' }, el('textarea', {
			ref: textarea,
			defaultValue: props.value,
			'aria-label': props.field.label,
			onChange: function (event) { if (!editor.current) props.onChange(event.target.value); },
			spellCheck: false
		}));
	}

	function DocumentPreview(props) {
		var documentState = useState(null);
		var status = useState('loading');
		var refreshed = useState(0);
		var scripts = useState(false);
		var inspect = useState(false);
		var fit = useState(true);
		var artboardWidth = useState(0);
		var selected = useState(null);
		var native = useState(null);
		var bridge = useRef(null);
		var nativeBridge = useRef(null);
		var frame = useRef(null);
		var stage = useRef(null);
		var sourceTarget = useRef(null);
		var nativeTarget = useRef(null);
		var scroll = useRef({ left: 0, top: 0 });
		var viewportWidth = Number.parseInt(devices[props.device].width || props.desktopWidth, 10);
		var scale = fit[0] && artboardWidth[0] ? Math.min(1, artboardWidth[0] / viewportWidth) : 1;
		var ids = JSON.stringify(props.sections.map(function (section) { return sourcePreview.idFor(section.id); }));
		var nativeIds = JSON.stringify(props.native.map(function (node) { return sourcePreview.idFor(node.id); }));

		function applyWidth(event) {
			var value = Number(event.currentTarget.value);
			if (Number.isInteger(value) && value >= 280 && value <= 1920) props.onWidth(value);
			else event.currentTarget.value = props.desktopWidth;
		}

		useLayoutEffect(function () {
			if (!stage.current || !window.ResizeObserver) return;
			var observer = new ResizeObserver(function (entries) { artboardWidth[1](entries[0].contentRect.width); });
			observer.observe(stage.current);
			return function () { observer.disconnect(); };
		}, [!!documentState[0], inspect[0]]);

		useEffect(function () {
			if (!config.previewUrl) return;
			var request = new AbortController();
			status[1]('loading');
			var timer = setTimeout(function () {
				var body = new URLSearchParams({
					post_id: config.postId,
					pb_nonce: config.nonce,
					content: props.content,
					section_ids: ids,
					native_ids: nativeIds,
					title: props.title,
					template: props.template,
					theme_meta: props.themeMeta
				});
				fetch(config.previewUrl, {
					method: 'POST',
					credentials: 'same-origin',
					redirect: 'error',
					signal: request.signal,
					body: body
				}).then(function (response) {
					if (!response.ok || response.headers.get('X-GT-PBB-Document') !== '1') throw new Error();
					return response.text();
				}).then(function (html) {
					var base = '<base href="' + escapeAttribute(config.permalink) + '">';
					var root = /<head(?:\s[^>]*)?>/i;
					if (!root.test(html)) throw new Error();
					if (request.signal.aborted) return;
					var previous = frame.current && frame.current.contentDocument;
					if (previous && previous.URL === 'about:srcdoc') {
						scroll.current = { left: previous.defaultView.scrollX, top: previous.defaultView.scrollY };
					}
					documentState[1]({ html: html.replace(root, function (head) { return head + base; }), sections: props.sections, native: props.native });
					status[1]('ready');
				}).catch(function () {
					if (!request.signal.aborted) status[1]('error');
				});
			}, 400);
			return function () {
				clearTimeout(timer);
				request.abort();
			};
		}, [props.content, props.title, props.template, props.themeMeta, ids, nativeIds, refreshed[0]]);

		function restore(id, reveal) {
			if (!id || scripts[0] || inspect[0] || !bridge.current || !nativeBridge.current) return;
			if (nativeTarget.current?.id !== id) {
				nativeTarget.current = null;
				native[1](null);
			}
			var last = sourceTarget.current;
			var path = last && last.id === id && last.path ? last.path.join('.') : '';
			if (!bridge.current.reselect(id, path, reveal)) {
				sourceTarget.current = null;
				selected[1](null);
			}
			nativeBridge.current.reselect(id, reveal);
		}

		useEffect(function () {
			if (props.reveal) restore(props.reveal.id, true);
		}, [props.reveal]);

		function connect(event) {
			var doc = event.currentTarget.contentDocument;
			if (scripts[0] || !doc || doc.URL !== 'about:srcdoc' || !doc.body) return;
			window.gtPbPreviewDom.prepareStaticThemeLayout(doc);
			bridge.current = sourcePreview.bind(doc, documentState[0].sections, documentState[0].native, {
				select: function (target) {
					sourceTarget.current = target;
					selected[1](target);
					if (!target) return;
					if (!target.native || nativeTarget.current?.id !== target.id) {
						nativeTarget.current = null;
						native[1](null);
					}
					props.onLayerSelect(target.id);
				},
				change: props.onEdit
			});
			nativeBridge.current = placement.bind(doc, documentState[0].native, {
				select: function (target) {
					nativeTarget.current = target;
					native[1](target);
					if (sourceTarget.current?.id !== target.id) {
						sourceTarget.current = null;
						selected[1](null);
					}
					props.onLayerSelect(target.id);
				},
				save: props.onPlacement
			});
			doc.defaultView.scrollTo(scroll.current.left, scroll.current.top);
			restore(props.selectedLayer, props.reveal?.id === props.selectedLayer && !sourceTarget.current && !nativeTarget.current);
		}

		if (!config.previewUrl) {
			return el('p', {}, __('Full-page preview of unsaved code requires unfiltered HTML access. The WordPress preview is available from the editor toolbar.'));
		}
		return el('div', { className: 'gt-pbb-workspace-visual' + (props.designOpen ? ' has-inspector' : '') },
			el('section', { className: 'gt-pbb-workspace-preview', 'aria-label': __('Page preview') },
				el('div', { className: 'gt-pbb-workspace-tools gt-pbb-preview-toolbar' },
					devices.map(function (device, index) {
						return el(Button, {
							key: device.label,
							variant: props.device === index ? 'primary' : 'tertiary',
							'aria-pressed': props.device === index,
							onClick: function () { props.onDevice(index); }
						}, device.label);
					}),
					props.device === 0 ? el('label', { className: 'gt-pbb-preview-width' },
						el('input', {
							'aria-label': __('Preview width'), type: 'number',
							min: 280, max: 1920, step: 1, defaultValue: props.desktopWidth,
							onBlur: applyWidth,
							onKeyDown: function (event) { if (event.key === 'Enter') { event.preventDefault(); applyWidth(event); } }
						}), 'px'
					) : el('output', { 'aria-label': __('Preview width') }, viewportWidth + 'px'),
					el(Button, {
						variant: 'tertiary', 'aria-pressed': fit[0], onClick: function () { fit[1](!fit[0]); }
					}, fit[0] ? __('Fit') : __('Actual size')),
					el(wp.components.CheckboxControl, {
						label: __('Run page scripts'),
						checked: scripts[0],
						onChange: function (value) {
							bridge.current = null; nativeBridge.current = null;
							sourceTarget.current = null; nativeTarget.current = null;
							selected[1](null); native[1](null); scripts[1](value);
						}
					}),
					el(Button, {
						variant: 'tertiary', 'aria-pressed': inspect[0],
						disabled: !documentState[0],
						onClick: function () { inspect[1](!inspect[0]); }
					}, inspect[0] ? __('Show page preview') : __('Inspect rendered HTML'))
				),
				el('div', { className: 'gt-pbb-preview-stage' },
					status[0] === 'error' && el('div', { className: 'gt-pbb-preview-error', role: 'alert' },
						__('The page preview could not be updated.'),
						el(Button, { variant: 'link', onClick: function () { refreshed[1](refreshed[0] + 1); } }, __('Retry'))
					),
					!documentState[0] && status[0] === 'loading' && el('p', { className: 'gt-pbb-preview-error', role: 'status' }, __('Loading page preview…')),
					documentState[0] && inspect[0] && el('textarea', {
						className: 'gt-pbb-rendered-source',
						'aria-label': __('Rendered page HTML'), readOnly: true,
						value: documentState[0].html.replace(/<!--gt-pb:(?:start|end):pb-[a-f0-9]{32}(?::block)?-->/g, '')
							.replace(/ data-pbb-native="pb-[a-f0-9]{32}"/g, '')
					}),
					documentState[0] && !inspect[0] && el('div', { className: 'gt-pbb-workspace-artboard', ref: stage },
						el('div', { className: 'gt-pbb-preview-scale', style: { width: viewportWidth * scale + 'px' } },
							el('iframe', {
								ref: frame,
								key: scripts[0] ? 'interaction' : 'layout',
								title: __('Page Blocks full-page preview'),
								sandbox: scripts[0] ? 'allow-scripts' : 'allow-same-origin',
								referrerPolicy: 'no-referrer',
								srcDoc: documentState[0].html,
								onLoad: connect,
								tabIndex: status[0] !== 'ready' ? -1 : undefined,
								style: {
									width: viewportWidth + 'px', height: 100 / scale + '%',
									transform: 'scale(' + scale + ')', pointerEvents: status[0] === 'ready' ? 'auto' : 'none'
								}
							})
						)
					)
				)
			),
			props.designOpen && el(WorkspaceInspector, {
				block: props.activeBlock, device: props.device, onDevice: props.onDevice,
				onOpenNative: props.onOpenNative, onCode: props.onCode, onEdit: props.onEdit,
				onEditText: function () { if (bridge.current) bridge.current.edit(); },
				source: !scripts[0] && selected[0]?.id === props.selectedLayer ? selected[0] : null,
				native: !scripts[0] && native[0]?.id === props.selectedLayer ?
					Object.assign({}, native[0], { canArrange: native[0].canArrange && viewportWidth > 768 }) : null,
				nativeBridge: nativeBridge.current
			})
		);
	}

	function WorkspaceInspector(props) {
		var tab = useState('content');
		var block = props.block;
		var design = block && config.design.blocks.includes(block.name) && window.gtPbEditorDesign;
		var legacy = props.source && !props.source.native;
		var label = block ? layerName(block) : __('Inspector');
		var deviceKeys = ['desktop', 'tablet', 'mobile'];
		return el('aside', { className: 'gt-pbb-workspace-inspector', 'aria-label': __('Inspector') },
			el('h2', { className: 'gt-pbb-panel-heading', title: label }, label),
			block && (design || legacy) && el('div', { className: 'gt-pbb-inspector-tabs' },
				['content', 'design'].map(function (name) {
					return el(Button, { key: name, variant: 'tertiary', 'aria-pressed': tab[0] === name, onClick: function () { tab[1](name); } },
						name === 'content' ? __('Content') : __('Design'));
				})
			),
			!block ? el('p', { className: 'gt-pbb-panel-empty' }, __('Select a block on the page or in Layers.')) :
				design && tab[0] === 'design' ? el(design.Controls, {
					key: block.clientId,
					attributes: block.attributes, name: block.name,
					clientId: block.clientId,
					setAttributes: function (patch) { wp.data.dispatch('core/block-editor').updateBlockAttributes(block.clientId, patch); },
					inWorkspace: true,
					device: deviceKeys[props.device],
					onViewport: function (key) { props.onDevice(deviceKeys.indexOf(key)); }
				}) : legacy && tab[0] === 'design' ? el(LegacyDesign, {
					key: props.source.id + ':' + props.source.path.join('.'),
					target: props.source, css: block.attributes.css || '',
					viewport: deviceKeys[props.device], onChange: props.onEdit
				}) : el(wp.element.Fragment, {},
					props.source && el(SourceControls, {
						key: props.source.id + ':' + (props.source.path || []).join('.') + ':' + (props.source.href || props.source.alt || ''),
						target: props.source, onEdit: props.onEdit, onEditText: props.onEditText
					}),
					props.native && el(NativeTools, {
						target: props.native, onOpen: props.onOpenNative, tools: props.nativeBridge
					}),
					config.blockNames.includes(block.name) ?
						el(Button, { variant: 'secondary', onClick: function () { props.onCode(block.clientId); } }, __('Open section code')) :
						!props.native && el(Button, {
							variant: 'secondary', onClick: function () { props.onOpenNative(block.clientId); }
						}, __('Edit in block editor'))
				)
		);
	}

	function LegacyDesign(props) {
		var styles = {
			'color': __('Text color'), 'background-color': __('Background color'), 'font-size': __('Font size'),
			'padding': __('Padding'), 'margin': __('Margin'), 'max-width': __('Maximum width'),
			'border-radius': __('Corner radius'), 'text-align': __('Text alignment')
		};
		var key = props.target.className.split(/\s+/).find(function (name) { return /^pb-node-[a-z0-9]+$/.test(name); });
		function change(property, value) {
			props.onChange(Object.assign({}, props.target, { style: true, property: property, value: value.trim(), viewport: props.viewport }));
		}
		return el(wp.element.Fragment, {},
			Object.entries(styles).map(function (entry) {
				var property = entry[0];
				var value = window.gtPbCanvasEditor.ruleValue(props.css, key, property, props.viewport);
				return el('div', { className: 'gt-pbb-design-field', key: props.viewport + ':' + property + ':' + value },
					el('label', { className: 'gt-pbb-legacy-style-label' }, entry[1],
						el('input', {
							type: 'text', defaultValue: value, placeholder: __('Inherit'),
							onBlur: function (event) { if (event.currentTarget.value !== value) change(property, event.currentTarget.value); },
							onKeyDown: function (event) {
								if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
							}
						})
					),
					value && el(Button, { variant: 'tertiary', label: __('Reset ') + entry[1], onClick: function () { change(property, ''); } }, __('Reset'))
				);
			})
		);
	}

	function NativeTools(props) {
		var target = props.target;
		var mode = useState('');
		useEffect(function () { mode[1](''); }, [target.id, target.freeform]);
		return el('div', { className: 'gt-pbb-workspace-tools' },
			el(Button, { variant: 'secondary', onClick: function () { props.onOpen(target.id); } }, __('Edit selected block')),
			target.canArrange && el(Button, { variant: 'secondary', onClick: function () { props.tools.setFreeform(!target.freeform); } },
				target.freeform ? __('Reset to normal flow') : __('Enable freeform')),
			target.canArrange && target.freeform && target.group !== target.id && ['move', 'resize'].map(function (action) {
				return el(Button, {
					key: action, variant: mode[0] === action ? 'primary' : 'secondary',
					'aria-pressed': mode[0] === action,
					onClick: function () { mode[1](action); props.tools.arrange(action); }
				}, action === 'move' ? __('Move block') : __('Resize block'));
			})
		);
	}

	function SourceControls(props) {
		var target = props.target;
		var field = target.href !== undefined ? 'href' : target.tagName === 'img' ? 'alt' : '';
		var value = useState(field ? target[field] : '');
		function save(event) {
			event.preventDefault();
			props.onEdit(Object.assign({}, target, { attribute: field, oldValue: target[field], value: value[0] }));
		}
		return el('div', { className: 'gt-pbb-workspace-tools' },
			target.tagName !== 'img' && el(Button, { variant: 'secondary', onClick: props.onEditText }, __('Edit text')),
			field && el('form', { className: 'gt-pbb-source-field', onSubmit: save },
				el(wp.components.TextControl, {
					label: field === 'href' ? __('Link URL') : __('Image alt text'),
					value: value[0], onChange: value[1]
				}),
				el(Button, { type: 'submit', variant: 'secondary', disabled: value[0] === target[field] }, __('Apply'))
			),
			target.tagName === 'img' && wp.blockEditor.MediaUpload && el(wp.blockEditor.MediaUploadCheck, {},
				el(wp.blockEditor.MediaUpload, {
					allowedTypes: ['image'],
					onSelect: function (media) {
						props.onEdit(Object.assign({}, target, { image: { id: media.id, url: media.url, alt: media.alt || '' } }));
					},
					render: function (media) {
						return el(Button, { variant: 'secondary', onClick: media.open }, __('Replace image'));
					}
				})
			)
		);
	}

	function Workspace() {
		var open = useState(false);
		var mode = useState('preview');
		var section = useState('');
		var layer = useState('');
		var layersOpen = useState(function () { return window.innerWidth >= 1050; });
		var designOpen = useState(function () { return window.innerWidth >= 1050; });
		var tab = useState(0);
		var device = useState(0);
		var desktopWidth = useState(function () { return Math.max(320, Math.min(1440, Math.round(window.innerWidth * 0.96 - 48))); });
		var state = wp.data.useSelect(function (select) {
			var editor = select('core/block-editor');
			return {
				canInsertCode: editor.canInsertBlockType(config.blockNames[0]),
				selected: editor.getSelectedBlockClientId()
			};
		}, []);

		return el(wp.element.Fragment, {},
			el(PluginPostStatusInfo, { className: 'gt-pbb-workspace-launcher' },
				el(Button, {
					variant: 'secondary',
					onClick: function () {
						var editor = wp.data.select('core/block-editor');
						var selected = editor.getBlock(state.selected);
						if (selected) layer[1](selected.clientId);
						if (selected && config.blockNames.indexOf(selected.name) !== -1) section[1](selected.clientId);
						open[1](true);
					}
				}, __('Page Blocks workspace'))
			),
			open[0] && el(Modal, {
				title: __('Page Blocks workspace'),
				className: 'gt-pbb-workspace',
				onRequestClose: function () { open[1](false); }
			}, el(WorkspaceContent, {
				canInsertCode: state.canInsertCode,
				onClose: function () { open[1](false); },
				mode: mode, section: section, tab: tab, device: device, desktopWidth: desktopWidth,
				layer: layer, layersOpen: layersOpen, designOpen: designOpen
			}))
		);
	}

	function InsertPanel(props) {
		var container = useState(false);
		var base = container[0] && props.container ? props.container : '';
		var editor = wp.data.select('core/block-editor');
		var entries = [
			{ name: 'core/group', variation: 'page-blocks-section', title: __('Section'), icon: 'layout' },
			{ name: 'core/group', variation: 'pbb-two-column-section', title: __('Two columns'), icon: 'columns' },
			{ name: 'core/group', variation: 'pbb-call-to-action', title: __('Call to action'), icon: 'button' },
			{ name: 'core/group', variation: 'pbb-post-grid', title: __('Post grid'), icon: 'grid-view' },
			{ name: 'core/heading', title: __('Heading'), icon: 'heading', attributes: { content: __('Section heading') } },
			{ name: 'core/paragraph', title: __('Paragraph'), icon: 'editor-paragraph', attributes: { content: __('Write your paragraph here.') } },
			{ name: 'core/buttons', title: __('Buttons'), icon: 'button', children: [['core/button', { text: __('Button text') }]] }
		];
		function add(entry) {
			var preset = entry.variation && wp.blocks.getBlockVariations(entry.name, 'inserter').find(function (item) { return item.name === entry.variation; });
			if (entry.variation && !preset) return;
			var children = preset ? preset.innerBlocks : entry.children;
			var attributes = preset ? preset.attributes : entry.attributes;
			props.onInsert(wp.blocks.createBlock(
				entry.name, attributes, children ? wp.blocks.createBlocksFromInnerBlocksTemplate(children) : []
			), base);
		}
		return el('section', { className: 'gt-pbb-insert', 'aria-label': __('Add blocks') },
			props.container && el(wp.components.CheckboxControl, {
				label: __('Insert inside selected container'), checked: container[0], onChange: container[1]
			}),
			el('div', { className: 'gt-pbb-insert-grid' },
				props.onStarters && el(Button, { variant: 'secondary', icon: 'editor-code', onClick: props.onStarters }, __('Starter Sections')),
				entries.map(function (entry) {
					return el(Button, {
						key: entry.variation || entry.name, variant: 'secondary', icon: entry.icon,
						disabled: !editor.canInsertBlockType(entry.name, base),
						onClick: function () { add(entry); }
					}, entry.title);
				}),
				wp.blockEditor.MediaUpload && el(wp.blockEditor.MediaUploadCheck, {},
					el(wp.blockEditor.MediaUpload, {
						allowedTypes: ['image'],
						onSelect: function (media) { props.onInsert(wp.blocks.createBlock('core/image', { id: media.id, url: media.url, alt: media.alt || '' }), base); },
						render: function (media) {
							return el(Button, { variant: 'secondary', icon: 'format-image', disabled: !editor.canInsertBlockType('core/image', base), onClick: media.open }, __('Image'));
						}
					})
				)
			)
		);
	}

	function WorkspaceContent(props) {
		var notice = useState('');
		var reveal = useState(null);
		var state = wp.data.useSelect(function (select) {
			var editor = select('core/block-editor');
			var post = select('core/editor');
			var blocks = editor.getBlocks();
			var meta = post.getEditedPostAttribute('meta') || {};
			var layout = {};
			(config.themeMeta || []).forEach(function (key) { if (Object.prototype.hasOwnProperty.call(meta, key)) layout[key] = meta[key]; });
			return {
				blocks: blocks, selected: props.layer[0] ? editor.getBlock(props.layer[0]) : null,
				sections: getSections(blocks, editor, []),
				native: getNativeNodes(blocks, editor, []),
				content: post.getEditedPostContent(),
				title: post.getEditedPostAttribute('title') || '',
				template: post.getEditedPostAttribute('template') || '',
				themeMeta: JSON.stringify(layout),
				saving: post.isSavingPost() || post.isAutosavingPost(),
				dirty: post.isEditedPostDirty(),
				published: ['publish', 'private', 'future'].includes(post.getEditedPostAttribute('status')),
				canUndo: post.hasEditorUndo && post.hasEditorUndo(),
				canRedo: post.hasEditorRedo && post.hasEditorRedo()
			};
		}, [props.layer[0]]);
		var active = state.sections.find(function (item) { return item.id === props.section[0]; }) || state.sections[0];
		var field = fields[props.tab[0]];
		var attrs = active && active.attributes;
		var canEdit = active && !active.disabled && !attrs.blockId && !attrs.blockSlug &&
			!(attrs.visualData && Object.keys(attrs.visualData).length);
		var showCode = props.mode[0] === 'code';
		var showDocument = props.mode[0] === 'preview' || showCode;
		var library = window.gtPbEditorLibrary;

		function selectLayer(id, show) {
			props.layer[1](id);
			if (state.sections.some(function (section) { return section.id === id; })) props.section[1](id);
			if (show) reveal[1]({ id: id });
		}

		function insert(blocks, root) {
			var editor = wp.data.select('core/block-editor');
			var items = Array.isArray(blocks) ? blocks : [blocks];
			var destination = root || '';
			var latest = editor.getBlockOrder(destination).length;
			if (!items.length || items.some(function (item) { return !editor.canInsertBlockType(item.name, destination); })) {
				throw new Error(__('The current page does not allow these blocks.'));
			}
			wp.data.dispatch('core/block-editor').insertBlocks(items, latest, destination, true);
			var firstCode = items.find(function (item) { return config.blockNames.includes(item.name); });
			if (firstCode) props.section[1](firstCode.clientId);
			selectLayer(items[0].clientId, true);
			props.mode[1]('preview');
		}

		function savePage() {
			var editor = wp.data.dispatch('core/editor');
			notice[1]('');
			Promise.resolve(editor.savePost()).then(function () {
				var post = wp.data.select('core/editor');
				if (post.didPostSaveRequestFail && post.didPostSaveRequestFail()) notice[1](__('WordPress could not save the page. Your changes are still in the editor.'));
			}).catch(function () { notice[1](__('WordPress could not save the page. Your changes are still in the editor.')); });
		}

		function chooseTemplate(value) {
			wp.data.dispatch('core/editor').editPost({ template: value === 'default-template' ? '' : value });
		}

		function update(value) {
			var patch = {};
			patch[field.key] = value;
			wp.data.dispatch('core/block-editor').updateBlockAttributes(active.id, patch);
		}

		function editSource(edit) {
			var editor = wp.data.select('core/block-editor');
			var block = editor.getBlock(edit.id);
			var result = edit.style ? sourcePreview.legacyStylePatch(block, edit, document) :
				edit.native ? sourcePreview.nativePatch(block, edit, document) : sourcePreview.apply(block, edit, document);
			if (result === null) {
				notice[1](edit.style ? __('Use a supported CSS value and select the element again if the HTML changed.') :
					__('The rendered element no longer matches its source. Select it again or edit the section code.'));
				return;
			}
			notice[1]('');
			wp.data.dispatch('core/block-editor').updateBlockAttributes(edit.id, edit.native || edit.style ? result : { content: result });
		}

		function savePlacement(model, reset) {
			if (!placement.save(model, reset)) {
				notice[1](__('This section changed or its blocks are locked. Select the section and try again.'));
			} else {
				notice[1]('');
			}
		}

		function convert() {
			var editor = wp.data.select('core/block-editor');
			var conversion = window.gtPbCanvasConversion;
			var rootId = editor.getBlockRootClientId(active.id);
			try {
				var source = conversion.codeToVisual(wp.blocks, Object.assign({}, attrs, { visualData: null }), document);
				var blocks = wp.blocks.parse(source);
				if (!blocks.length || !editor.canInsertBlockType(blocks[0].name, rootId) ||
					(editor.canRemoveBlock && !editor.canRemoveBlock(active.id))) {
					notice[1](__('This section cannot be replaced in its current container.'));
					return;
				}
				if (!window.confirm(__('Convert this section to editable blocks? WordPress block markup can affect its appearance. You can review the result and undo the conversion before saving.'))) return;
				wp.data.dispatch('core/block-editor').replaceBlocks(active.id, blocks);
				selectLayer(blocks[0].clientId, true);
				props.mode[1]('preview');
			} catch (error) {
				notice[1](error.message);
			}
		}

		return el(wp.element.Fragment, {},
			el('div', { className: 'gt-pbb-workspace-tools gt-pbb-builder-toolbar' },
				el('div', { className: 'gt-pbb-toolbar-group gt-pbb-mode-switch', role: 'group', 'aria-label': __('View mode') },
					el(Button, {
						variant: props.mode[0] === 'preview' ? 'primary' : 'secondary',
						'aria-pressed': props.mode[0] === 'preview',
						onClick: function () { props.mode[1]('preview'); }
					}, icon('layout'), __('Visual')),
					el(Button, {
						variant: showCode ? 'primary' : 'secondary',
						'aria-pressed': showCode,
						onClick: function () { props.mode[1]('code'); }
					}, icon('code'), __('Code'))
				),
				library && ['library', 'transfer'].map(function (mode) {
					var activeMode = props.mode[0] === mode || (mode === 'library' && props.mode[0] === 'starters');
					return el(Button, {
						key: mode, variant: activeMode ? 'primary' : 'secondary',
						'aria-pressed': activeMode, onClick: function () { props.mode[1](mode); }
					}, mode === 'library' && icon('books'), mode === 'library' ? __('Section library') : __('Import or export'));
				}),
				el(Button, {
					variant: props.mode[0] === 'insert' ? 'primary' : 'secondary',
					'aria-pressed': props.mode[0] === 'insert',
					onClick: function () { props.mode[1]('insert'); }
				}, icon('plus'), __('Add blocks')),
				showDocument && config.templates && config.templates.length > 1 && el(wp.components.SelectControl, {
					className: 'gt-pbb-template-control',
					label: __('Page template'), hideLabelFromVision: true,
					value: state.template || 'default-template', onChange: chooseTemplate,
					options: config.templates.map(function (template) { return { value: template.slug, label: template.label }; })
				}),
				config.revisionsUrl && el(Button, { variant: 'link', href: config.revisionsUrl, target: '_blank', rel: 'noopener' }, __('Compare revisions')),
				config.siteEditorUrl && el(Button, { variant: 'link', href: config.siteEditorUrl, target: '_blank', rel: 'noopener' }, __('Site templates')),
				el('div', { className: 'gt-pbb-builder-toolbar-end' },
					showDocument && !showCode && el(Button, {
						variant: 'tertiary', 'aria-pressed': props.layersOpen[0],
						onClick: function () { props.layersOpen[1](!props.layersOpen[0]); }
					}, icon('layout-sidebar'), __('Layers')),
					showDocument && el(Button, {
						variant: 'tertiary', 'aria-pressed': props.designOpen[0],
						onClick: function () { props.designOpen[1](!props.designOpen[0]); }
					}, icon('settings'), __('Inspector')),
					el(Button, {
						icon: 'undo', label: __('Undo'), disabled: !state.canUndo,
						onClick: function () { wp.data.dispatch('core/editor').undo(); }
					}),
					el(Button, {
						icon: 'redo', label: __('Redo'), disabled: !state.canRedo,
						onClick: function () { wp.data.dispatch('core/editor').redo(); }
					}),
					el(Button, {
						variant: 'primary', disabled: !state.dirty || state.saving, isBusy: state.saving, onClick: savePage
					}, state.published ? __('Save changes') : __('Save draft'))
				)
			),
			['library', 'starters'].includes(props.mode[0]) && library && el(library.SectionLibrary, {
				tab: props.mode[0], onTabChange: props.mode[1], onInsert: insert, canInsert: props.canInsertCode
			}),
			props.mode[0] === 'transfer' && library && el(library.Transfer, { content: state.content, onImport: insert }),
			props.mode[0] === 'insert' && el(InsertPanel, {
				onStarters: library && window.gtPbSectionStarters ? function () { props.mode[1]('starters'); } : null,
				onInsert: function (items, root) {
					try { insert(items, root); } catch (error) { notice[1](error.message); }
				},
				container: state.selected && ['core/group', 'core/column', 'core/cover'].includes(state.selected.name) ? state.selected.clientId : ''
			}),
			showDocument && el('div', { className: 'gt-pbb-workspace-body' + (showCode ? ' has-code' : props.layersOpen[0] ? ' has-layers' : '') },
				!showCode && props.layersOpen[0] && el(Layers, {
					blocks: state.blocks, selected: props.layer[0],
					onSelect: function (id) { selectLayer(id, true); }
				}),
				showCode && el('div', { className: 'gt-pbb-workspace-code' },
					active ? el(wp.components.SelectControl, {
						label: __('Code section'),
						value: active.id,
						options: state.sections.map(function (section, index) {
							return { value: section.id, label: section.attributes.name || wp.i18n.sprintf(__('Page Block %d'), index + 1) };
						}),
						onChange: function (id) { notice[1](''); selectLayer(id, true); }
					}) : el('p', {}, __('Insert a Page Block to add HTML, CSS, and JavaScript.')),
					canEdit && el('div', { className: 'gt-pbb-workspace-tools' },
						fields.map(function (item, index) {
							return el(Button, {
								key: item.type,
								variant: index === props.tab[0] ? 'primary' : 'secondary',
								'aria-pressed': index === props.tab[0],
								onClick: function () { props.tab[1](index); }
							}, item.label);
						})
					),
					canEdit && el(SourceEditor, { key: active.id + ':' + field.key, field: field, value: attrs[field.key] || '', onChange: update }),
					canEdit && !!attrs.content && !attrs.phpExec && !attrs.format && window.gtPbCanvasConversion &&
						el(Button, { variant: 'secondary', onClick: convert }, __('Convert to editable blocks')),
					active && !canEdit && el('p', {}, __('Open this block in the editor or library to work with its source.'))
				),
				el('div', { className: 'gt-pbb-canvas-wrap' },
					el(DocumentPreview, {
					content: state.content, title: state.title, template: state.template, themeMeta: state.themeMeta,
					sections: state.sections, native: state.native, onEdit: editSource,
					activeBlock: state.selected, selectedLayer: props.layer[0], designOpen: props.designOpen[0],
					reveal: reveal[0], onLayerSelect: selectLayer,
					onCode: function (id) { selectLayer(id, false); props.mode[1]('code'); },
					onPlacement: savePlacement,
					onOpenNative: function (id) {
						wp.data.dispatch('core/block-editor').selectBlock(id);
						props.onClose();
					},
					device: props.device[0], desktopWidth: props.desktopWidth[0], onWidth: props.desktopWidth[1], onDevice: props.device[1]
					})
				)
			),
			notice[0] && el('p', { className: 'gt-pbb-workspace-notice', role: 'alert' }, notice[0])
		);
	}

	wp.plugins.registerPlugin('gt-pb-editor-workspace', { render: Workspace });
})(window.wp, window.gtPbEditorWorkspace);
