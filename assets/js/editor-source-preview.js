/* Source-backed operations in the script-disabled document preview. */
(function (window) {
	'use strict';

	var sourceDom = window.gtPbPreviewDom;
	var editableTags = 'h1,h2,h3,h4,h5,h6,p,li,td,th,figcaption,blockquote,label,cite,dt,dd,summary,a,button,img';
	var nativeText = { 'core/heading': 'content', 'core/paragraph': 'content', 'core/list-item': 'content', 'core/button': 'text' };

	function idFor(clientId) {
		return 'pb-' + clientId.replace(/-/g, '');
	}

	function writable(attributes) {
		return attributes && !attributes.blockId && !attributes.blockSlug && !attributes.phpExec &&
			!attributes.format && !attributes.nativeContent &&
			!(attributes.visualData && Object.keys(attributes.visualData).length);
	}

	function findSource(node, sections) {
		var root = node.closest('[data-pb-section]');
		var section = root && sections.get(root.dataset.pbSection);
		if (!section || section.disabled || !writable(section.attributes)) return null;

		var path = [];
		var current = node;
		while (current !== root) {
			path.unshift(Array.prototype.indexOf.call(current.parentElement.children, current));
			current = current.parentElement;
		}
		path.unshift(Number(root.dataset.pbRootIndex));
		var edit = { path: path, tagName: node.localName };
		var content = section.attributes.content || '';
		var doc = node.ownerDocument;
		var hasNestedLayout = node.querySelector('div,section,article,ul,ol,table,form,header,footer,nav,aside,[data-pb-section]');
		if (edit.tagName === 'img') {
			var src = node.getAttribute('src') || '';
			if (sourceDom.replaceAttribute(content, Object.assign({ oldValue: src }, edit), 'src', src, doc) === null) return null;
			edit.src = src;
			edit.alt = node.getAttribute('alt') || '';
		} else {
			edit.oldHtml = node.innerHTML;
			edit.newHtml = edit.oldHtml;
			if (hasNestedLayout || sourceDom.replaceInnerHtml(content, edit, doc) === null) return null;
			if (edit.tagName === 'a') edit.href = node.getAttribute('href') || '';
		}
		edit.id = section.id;
		edit.source = content;
		edit.className = node.getAttribute('class') || '';
		return edit;
	}

	function safeUrl(value, image) {
		if (!value) return !image;
		try {
			var protocol = new URL(value, window.location.href).protocol;
			return (image ? ['http:', 'https:'] : ['http:', 'https:', 'mailto:', 'tel:']).includes(protocol);
		} catch (error) {
			return false;
		}
	}

	function valueHtml(value) {
		return typeof value === 'string' ? value : value && typeof value.toHTMLString === 'function' ? value.toHTMLString() : '';
	}

	function isBound(attributes, field) {
		return !!(attributes.metadata && attributes.metadata.bindings && attributes.metadata.bindings[field]);
	}

	function findNative(node, records) {
		// A native container can also hold legacy HTML. Only its own content maps to attributes.
		if (node.closest('[data-pb-section]')) return null;
		var root = node.closest('[data-pbb-native]');
		var block = root && records.get(root.dataset.pbbNative);
		if (!block || block.disabled) return null;
		var attrs = block.attributes;
		var edit = { id: block.id, name: block.name, native: true, tagName: node.localName };
		if (block.name === 'core/image' && node === root.querySelector('img') && !isBound(attrs, 'url') && !isBound(attrs, 'alt')) {
			edit.src = attrs.url || '';
			edit.alt = attrs.alt || '';
			edit.mediaId = attrs.id;
			return edit;
		}
		var field = nativeText[block.name];
		if (!field || isBound(attrs, field)) return null;
		var contentNode = block.name === 'core/button' ? root.querySelector('.wp-block-button__link') : root;
		if (node !== contentNode || node.querySelector('[data-pbb-native],div,section,ul,ol')) return null;
		var source = node.ownerDocument.createElement('template');
		source.innerHTML = valueHtml(attrs[field]);
		if (source.innerHTML !== node.innerHTML) return null;
		edit.field = field;
		edit.oldHtml = node.innerHTML;
		edit.nativeHtml = valueHtml(attrs[field]);
		if (edit.tagName === 'a' && !isBound(attrs, 'url')) edit.href = attrs.url || '';
		return edit;
	}

	function nativePatch(block, edit, doc) {
		if (!block || block.name !== edit.name || block.clientId !== edit.id) return null;
		var editor = window.wp.data.select('core/block-editor');
		if (editor.getBlockEditingMode && editor.getBlockEditingMode(block.clientId) !== 'default') return null;
		var attrs = block.attributes;
		if (block.name === 'core/image') {
			if (isBound(attrs, 'url') || isBound(attrs, 'alt') || (attrs.url || '') !== edit.src ||
				(attrs.alt || '') !== edit.alt || attrs.id !== edit.mediaId) return null;
			if (edit.image && safeUrl(edit.image.url, true)) {
				return { id: Number(edit.image.id) || undefined, url: edit.image.url, alt: edit.image.alt || '', sizeSlug: undefined };
			}
			return edit.attribute === 'alt' ? { alt: edit.value } : null;
		}
		var field = nativeText[block.name];
		if (!field || edit.field !== field || isBound(attrs, field) || valueHtml(attrs[field]) !== edit.nativeHtml) return null;
		if (edit.attribute === 'href') {
			return block.name === 'core/button' && !isBound(attrs, 'url') && (attrs.url || '') === edit.oldValue &&
				safeUrl(edit.value, false) ? { url: edit.value || undefined } : null;
		}
		if (typeof edit.newHtml !== 'string') return null;
		var content = doc.createElement('template');
		content.innerHTML = edit.newHtml;
		if (content.content.querySelector('script,style,iframe,div,section,ol,ul,form,[data-pbb-native],[data-pb-section]')) return null;
		return { [field]: content.innerHTML };
	}

	function apply(block, edit, doc) {
		if (!block || block.clientId !== edit.id || !writable(block.attributes) || block.attributes.content !== edit.source) return null;

		var selector = window.wp.data.select('core/block-editor');
		if (selector.getBlockEditingMode && selector.getBlockEditingMode(block.clientId) !== 'default') return null;
		if (edit.image) {
			return safeUrl(edit.image.url, true) ? sourceDom.replaceImageSource(edit.source, edit, edit.image, doc) : null;
		}
		if (edit.attribute) {
			if (edit.attribute === 'href' && !safeUrl(edit.value, false)) return null;
			return sourceDom.replaceAttribute(edit.source, edit, edit.attribute, edit.value, doc);
		}
		return sourceDom.replaceInnerHtml(edit.source, edit, doc);
	}

	function legacyStylePatch(block, edit, doc) {
		var editor = window.wp.data.select('core/block-editor');
		if (!block || block.clientId !== edit.id || !writable(block.attributes) || block.attributes.content !== edit.source ||
			(editor.getBlockEditingMode && editor.getBlockEditingMode(block.clientId) !== 'default') ||
			!['desktop', 'tablet', 'mobile'].includes(edit.viewport)) return null;
		var names = edit.className.split(/\s+/).filter(Boolean);
		var token = names.find(function (name) { return /^pb-node-[a-z0-9]+$/.test(name); });
		if (!token && !edit.value) return {};
		var content = edit.source;
		if (!token) {
			token = 'pb-node-' + Math.random().toString(36).slice(2, 14);
			content = sourceDom.replaceAttribute(content, Object.assign({ oldValue: edit.className }, edit), 'class',
				names.concat(token).join(' '), doc);
			if (content === null) return null;
		}
		var css = window.gtPbCanvasEditor.setRule(block.attributes.css || '', token, '.' + token + '.' + token,
			edit.property, edit.value, edit.viewport);
		return css === null ? null : { content: content, css: css };
	}

	function bind(doc, snapshot, native, handlers) {
		var element = null;
		var active = null;
		var sections = new Map(snapshot.map(function (section) { return [idFor(section.id), section]; }));
		var nativeBlocks = new Map(native.map(function (block) { return [idFor(block.id), block]; }));
		sourceDom.markSections(doc);

		var styles = doc.createElement('style');
		styles.textContent = '[data-pbb-source-target]{cursor:pointer}[data-pbb-source-target]:focus-visible,[data-pbb-source-active],[data-pbb-native-active]{outline:2px solid #3858e9;outline-offset:3px}[contenteditable="plaintext-only"]{cursor:text}';
		doc.head.appendChild(styles);
		var targets = new Map();
		doc.body.querySelectorAll(editableTags).forEach(function (node) {
			var source = findSource(node, sections) || findNative(node, nativeBlocks);
			if (!source) return;
			targets.set(node, source);
		});
		targets.forEach(function (source, node) {
			var parent = node.parentElement.closest(editableTags);
			if (targets.has(parent)) return;
			if (!node.hasAttribute('tabindex') && !node.matches('a[href],button')) node.tabIndex = 0;
			node.setAttribute('data-pbb-source-target', '');
		});

		function target(node) {
			var candidate = node.closest(editableTags);
			return targets.has(candidate) ? candidate : null;
		}

		function select(node) {
			if (element) element.removeAttribute('data-pbb-source-active');
			element = node;
			var placement = doc.querySelector('[data-pbb-native-active]');
			if (placement) placement.removeAttribute('data-pbb-native-active');
			if (element) element.setAttribute('data-pbb-source-active', '');
			handlers.select(targets.get(element) || null);
		}

		function finish(cancel) {
			if (!active) return;
			var editing = active;
			var node = editing.node;
			active = null;
			node.removeAttribute('contenteditable');
			if (cancel) node.innerHTML = editing.edit.oldHtml;
			if (!cancel && node.innerHTML !== editing.edit.oldHtml) {
				handlers.change(Object.assign({}, editing.edit, { newHtml: node.innerHTML }));
			}
		}

		function start(node) {
			var edit = targets.get(node);
			if (!edit || edit.tagName === 'img' || active) return;
			select(node);
			active = { node: node, edit: edit };
			node.contentEditable = 'plaintext-only';
			node.focus();
		}

		doc.addEventListener('click', function (event) {
			var node = target(event.target);
			if (event.target.closest('a,button,input,select,textarea')) event.preventDefault();
			if (node) select(node);
		});
		doc.addEventListener('submit', function (event) { event.preventDefault(); });
		doc.addEventListener('dblclick', function (event) {
			var node = target(event.target);
			if (node) {
				event.preventDefault();
				start(node);
			}
		});
		doc.addEventListener('focusin', function (event) {
			var node = target(event.target);
			if (node) select(node);
		});
		doc.addEventListener('focusout', function (event) {
			if (active && event.target === active.node) finish(false);
		});
		doc.addEventListener('keydown', function (event) {
			if (event.isComposing) return;
			if (active && event.key === 'Escape') {
				event.preventDefault();
				finish(true);
			} else if (active && event.key === 'Enter' && !event.shiftKey) {
				event.preventDefault();
				finish(false);
			} else if (!active && event.key === 'Enter' && target(event.target)) {
				event.preventDefault();
				start(target(event.target));
			}
		});
		return {
			edit: function () { if (element) start(element); },
			reselect: function (id, path, reveal) {
				for (var pair of targets) {
					if (pair[1].id !== id || (path && (!pair[1].path || pair[1].path.join('.') !== path))) continue;
					select(pair[0]);
					if (reveal) pair[0].scrollIntoView({ block: 'nearest', inline: 'nearest' });
					return true;
				}
				if (reveal) {
					var root = doc.querySelector('[data-pb-section="' + idFor(id) + '"]');
					if (root) root.scrollIntoView({ block: 'nearest', inline: 'nearest' });
				}
				return false;
			}
		};
	}

	window.gtPbEditorSourcePreview = { idFor: idFor, bind: bind, apply: apply, nativePatch: nativePatch, legacyStylePatch: legacyStylePatch };
})(window);
