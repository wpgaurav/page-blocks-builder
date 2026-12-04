/* Freeform positioning writes the same scoped grid CSS used by the standalone canvas. */
(function (window) {
	'use strict';
	var wp = window.wp;
	var source = window.gtPbEditorSourcePreview;
	var solver = window.gtPbCanvasLayout;
	var layoutName = 'Page Blocks canvas styles';
	var pageBlock = 'gt-page-block/page-block';
	var layoutPattern = /\/\* Page Blocks canvas layout \*\/[\s\S]*?\/\* Page Blocks canvas layout end \*\//g;

	function names(block) {
		return (block.attributes.className || '').split(/\s+/).filter(Boolean);
	}

	function ownClass(block, pattern, prefix) {
		return names(block).find(function (name) { return pattern.test(name); }) || prefix + block.clientId.replace(/-/g, '');
	}

	function helper(block) {
		return (block.innerBlocks || []).find(function (child) {
			return child.name === pageBlock && child.attributes.name === layoutName &&
				!child.attributes.content && !child.attributes.js && !child.attributes.phpExec &&
				!child.attributes.blockId && !child.attributes.blockSlug;
		});
	}

	function savedLayout(css) {
		var rules = (css || '').match(layoutPattern);
		if (!rules || !window.CSSStyleSheet || !window.CSSStyleSheet.prototype.replaceSync) return '';
		var sheet = new window.CSSStyleSheet();
		function scoped(items) {
			return Array.from(items).every(function (item) {
				if (item.type === 4) return scoped(item.cssRules);
				return item.type === 1 && !item.selectorText.includes(',') &&
					/^\.pb-freeform\.pb-layout-[a-z0-9]+(?:$|\s*>)/.test(item.selectorText);
			});
		}
		return rules.filter(function (value) {
			if (/url\s*\(|@import|<|\\/i.test(value)) return false;
			sheet.replaceSync(value);
			return scoped(sheet.cssRules);
		}).join('\n');
	}

	function replaceLayout(css, rules) {
		return ((css || '').replace(layoutPattern, '').trim() + '\n' + (rules || '')).trim();
	}

	function save(model, reset) {
		var editor = wp.data.select('core/block-editor');
		var group = editor.getBlock(model.id);
		if (!group || group.name !== 'core/group' ||
			(editor.getBlockEditingMode && editor.getBlockEditingMode(group.clientId) !== 'default')) return false;
		var asset = helper(group);
		var children = group.innerBlocks.filter(function (child) { return !asset || child.clientId !== asset.clientId; });
		if (children.map(function (child) { return child.clientId; }).join(',') !== model.items.map(function (item) { return item.id; }).join(',')) return false;
		if (!reset && editor.getBlockEditingMode && children.some(function (child) { return editor.getBlockEditingMode(child.clientId) !== 'default'; })) return false;
		if (!reset && !asset && !editor.canInsertBlockType(pageBlock, group.clientId)) return false;

		var css = reset ? '' : solver.css(model.scope, model.items, model.width, model.height, model.precise);
		if (!reset && !css) return false;

		var blockEditor = wp.data.dispatch('core/block-editor');
		var run = wp.data.batch || function (callback) { callback(); };
		run(function () {
			var groupClasses = names(group).filter(function (name) { return name !== 'pb-freeform' && !/^pb-layout-[a-z0-9]+$/.test(name); });
			if (!reset) {
				groupClasses = groupClasses.concat('pb-freeform', model.scope);
				children.forEach(function (child, index) {
					var token = model.items[index].key;
					var classes = names(child);
					if (!classes.includes(token)) {
						blockEditor.updateBlockAttributes(child.clientId, { className: classes.concat(token).join(' ') });
					}
				});
			}
			blockEditor.updateBlockAttributes(group.clientId, { className: groupClasses.join(' ') || undefined });
			var updated = replaceLayout(asset && asset.attributes.css, css);
			if (asset) {
				if (updated) blockEditor.updateBlockAttributes(asset.clientId, { css: updated });
				else if (!editor.canRemoveBlock || editor.canRemoveBlock(asset.clientId)) blockEditor.removeBlock(asset.clientId);
			} else if (updated) {
				blockEditor.insertBlocks(wp.blocks.createBlock(pageBlock, { name: layoutName, css: updated, cssOutput: 'inline' }), 0, group.clientId, false);
			}
		});
		return true;
	}

	function measure(doc, selection) {
		var editor = wp.data.select('core/block-editor');
		var block = editor.getBlock(selection.id);
		if (!block) return null;
		var parentId = editor.getBlockRootClientId(block.clientId);
		var parent = editor.getBlock(parentId);
		var group = block.name === 'core/group' && (!parent || !names(parent).includes('pb-freeform')) ? block : parent;
		if (!group || group.name !== 'core/group') return null;
		var layoutRoot = doc.querySelector('[data-pbb-native="' + source.idFor(group.clientId) + '"]');
		if (!layoutRoot) return null;
		var win = doc.defaultView;
		var rect = layoutRoot.getBoundingClientRect();
		var computed = win.getComputedStyle(layoutRoot);
		var numeric = function (style, property) { return parseFloat(style[property]) || 0; };
		var asset = helper(group);
		var width = rect.width - numeric(computed, 'borderLeftWidth') - numeric(computed, 'borderRightWidth') -
			numeric(computed, 'paddingLeft') - numeric(computed, 'paddingRight');
		var x0 = rect.left + numeric(computed, 'borderLeftWidth') + numeric(computed, 'paddingLeft');
		var y0 = rect.top + numeric(computed, 'borderTopWidth') + numeric(computed, 'paddingTop');

		var children = group.innerBlocks.filter(function (child) { return !asset || child.clientId !== asset.clientId; });
		if (!children.length || width <= 0) return null;
		var items = children.map(function (child) {
			var node = layoutRoot.querySelector('[data-pbb-native="' + source.idFor(child.clientId) + '"]');
			if (!node || node.parentElement !== layoutRoot) return null;
			var size = node.getBoundingClientRect();
			var css = win.getComputedStyle(node);
			return {
				id: child.clientId, key: ownClass(child, /^pb-node-[a-z0-9]+$/, 'pb-node-'), type: child.name,
				x: size.x - x0, y: size.y - y0, w: size.width, h: size.height,
				ml: numeric(css, 'marginLeft'), mr: numeric(css, 'marginRight'),
				mt: numeric(css, 'marginTop'), mb: numeric(css, 'marginBottom')
			};
		});
		if (items.some(function (item) { return !item || !item.w || !item.h; })) return null;

		return {
			id: group.clientId, width: width, height: rect.height, items: items, x0: x0, y0: y0,
			scope: ownClass(group, /^pb-layout-[a-z0-9]+$/, 'pb-layout-'),
			freeform: names(group).includes('pb-freeform')
		};
	}

	function bind(doc, records, handlers) {
		var byId = new Map(records.map(function (record) { return [source.idFor(record.id), record]; }));
		var selected = null;
		var armed = '';
		var drag = null;
		var ghost = null;
		doc.querySelectorAll('[data-pbb-native]').forEach(function (node) {
			if (!node.hasAttribute('tabindex')) node.tabIndex = 0;
		});

		function model() { return selected && measure(doc, selected); }

		function select(target) {
			if (target.closest('[data-pb-section]')) return;
			var node = target.closest('[data-pbb-native]');
			var record = node && byId.get(node.dataset.pbbNative);
			if (!record) return;
			selected = record;
			var previous = doc.querySelector('[data-pbb-native-active]');
			if (previous) previous.removeAttribute('data-pbb-native-active');
			node.setAttribute('data-pbb-native-active', '');
			var layout = model();
			handlers.select({
				id: record.id, name: record.name, group: layout && layout.id,
				freeform: layout && layout.freeform, canArrange: !!layout && doc.defaultView.innerWidth > 768
			});
		}

		function stop() {
			if (ghost) ghost.remove();
			ghost = null;
			drag = null;
		}

		function nudge(layout, item, dx, dy, resize, precise) {
			var index = layout.items.indexOf(item);
			var next = Object.assign({}, item);
			if (resize) {
				next.w = Math.max(40, Math.min(layout.width - next.x, next.w + dx));
				next.h = Math.max(24, next.h + dy);
			} else {
				next.x = Math.max(0, Math.min(layout.width - next.w, next.x + dx));
				next.y = Math.max(0, next.y + dy);
				var others = layout.items.filter(function (entry) { return entry.id !== next.id; });
				var snapped = solver.snap(next, others, layout.width, layout.height, precise);
				next.x = Math.max(0, Math.min(layout.width - next.w, snapped.x));
				next.y = Math.max(0, snapped.y);
			}
			layout.items[index] = next;
			return next;
		}

		doc.addEventListener('click', function (event) { if (!armed) select(event.target); });
		doc.addEventListener('focusin', function (event) { if (!armed) select(event.target); });
		doc.addEventListener('pointerdown', function (event) {
			var target = event.target.closest('[data-pbb-native]');
			if (!armed || !selected || !target || target.dataset.pbbNative !== source.idFor(selected.id)) return;
			var layout = model();
			var item = layout && layout.items.find(function (entry) { return entry.id === selected.id; });
			if (!item || !layout.freeform || doc.defaultView.innerWidth <= 768) return;
			event.preventDefault();
			target.setPointerCapture(event.pointerId);
			drag = { item: item, layout: layout, x: event.clientX, y: event.clientY, pointer: event.pointerId };
			ghost = doc.createElement('div');
			ghost.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;outline:2px dashed #3858e9;background:rgba(56,88,233,.12)';
			doc.body.appendChild(ghost);
		}, true);
		doc.addEventListener('pointermove', function (event) {
			if (!drag || drag.pointer !== event.pointerId) return;
			var dx = event.clientX - drag.x;
			var dy = event.clientY - drag.y;
			if (event.shiftKey && armed === 'move') { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
			var layout = Object.assign({}, drag.layout, { items: drag.layout.items.slice(), precise: event.ctrlKey || event.metaKey });
			var item = nudge(layout, drag.item, dx, dy, armed === 'resize', layout.precise);
			drag.next = layout;
			Object.assign(ghost.style, {
				left: layout.x0 + item.x + 'px', top: layout.y0 + item.y + 'px',
				width: item.w + 'px', height: item.h + 'px'
			});
		});
		doc.addEventListener('pointerup', function (event) {
			if (!drag || drag.pointer !== event.pointerId) return;
			if (drag.next) handlers.save(drag.next, false);
			stop();
			armed = '';
		});
		doc.addEventListener('pointercancel', stop);
		doc.addEventListener('keydown', function (event) {
			if (event.key === 'Escape') { stop(); armed = ''; return; }
			if (!armed || !selected || !/^Arrow/.test(event.key)) return;
			var layout = model();
			var item = layout && layout.items.find(function (entry) { return entry.id === selected.id; });
			if (!item || !layout.freeform || doc.defaultView.innerWidth <= 768) return;
			event.preventDefault();
			var delta = event.shiftKey ? 8 : 1;
			var dx = event.key === 'ArrowLeft' ? -delta : event.key === 'ArrowRight' ? delta : 0;
			var dy = event.key === 'ArrowUp' ? -delta : event.key === 'ArrowDown' ? delta : 0;
			nudge(layout, item, dx, dy, armed === 'resize', true);
			handlers.save(layout, false);
		});

		return {
			reselect: function (id, reveal) {
				var node = doc.querySelector('[data-pbb-native="' + source.idFor(id) + '"]');
				if (node) {
					select(node);
					if (reveal) node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
				}
			},
			arrange: function (mode) {
				armed = mode;
				var target = selected && doc.querySelector('[data-pbb-native="' + source.idFor(selected.id) + '"]');
				if (target) { if (!target.hasAttribute('tabindex')) target.tabIndex = 0; target.focus(); }
			},
			setFreeform: function (enabled) {
				var layout = model();
				if (layout && (!enabled || doc.defaultView.innerWidth > 768)) handlers.save(layout, !enabled);
			}
		};
	}

	window.gtPbEditorPlacement = { bind: bind, save: save, savedLayout: savedLayout };
})(window);
