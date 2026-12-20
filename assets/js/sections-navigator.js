/* The standalone workspace outline. Section IDs belong to the builder session. */
(function() {
	'use strict';

	var win = window;
	var doc = win.document;
	var excerpts = new WeakMap();

	// The theme styles the page and its preview. The menu needs its own
	// style scope because it floats outside the editor's main layout.
	var menuStyles = `
		:host {
			all: initial !important;
		}
		.md-pb-outline-menu {
			position: fixed;
			z-index: 100100;
			display: grid;
			box-sizing: border-box;
			width: min(224px, calc(100vw - 16px));
			max-height: calc(100vh - 16px);
			padding: 4px;
			overflow: auto;
			border: 1px solid var(--pb-border, #dcdcde);
			border-radius: 6px;
			background: var(--pb-surface, #fff);
			color: var(--pb-text, #1e1e1e);
			box-shadow: var(--pb-shadow, 0 2px 6px rgb(0 0 0 / 12%));
			font: 13px/1.4 var(--pb-font-ui, system-ui, sans-serif);
			color-scheme: light;
		}
		button {
			appearance: none;
			box-sizing: border-box;
			min-height: 28px;
			margin: 0;
			padding: 5px 8px;
			border: 0;
			border-radius: 4px;
			background: transparent;
			color: inherit;
			font: inherit;
			text-align: start;
			cursor: pointer;
		}
		button:hover,
		button:focus-visible {
			background: var(--pb-accent-dim, #f0f3ff);
		}
		button:focus-visible {
			outline: 2px solid var(--pb-accent, #3858e9);
			outline-offset: -2px;
		}
		.is-destructive {
			color: var(--pb-danger, #b32d2e);
		}
		.md-pb-outline-menu-rule {
			border-top: 1px solid var(--pb-border, #dcdcde);
			margin: 4px 0;
		}
	`;

	function element(tag, className, text) {
		var node = doc.createElement(tag);
		if (className) node.className = className;
		if (text) node.textContent = text;
		return node;
	}

	function button(text, className, action) {
		var node = element('button', className, text);
		node.type = 'button';
		node.addEventListener('click', action);
		return node;
	}

	function excerpt(section) {
		var source = section.kind === 'foreign' ? section.serialized : section.content;
		var cached = excerpts.get(section);
		if (cached && cached.source === source) return cached.text;
		var template = element('template');
		template.innerHTML = source || '';
		template.content.querySelectorAll('script,style,template,iframe,object,embed,noscript').forEach(function(node) { node.remove(); });
		var heading = template.content.querySelector('h1,h2,h3,h4,h5,h6');
		function plain(text) {
			return text.replace(/\[\/?[a-zA-Z][\w-]*(?:\s[^\]]*)?\s*\/?\]/g, '').replace(/\s+/g, ' ').trim();
		}
		var text = plain(heading ? heading.textContent : '') || plain(template.content.textContent);
		text = text.length > 120 ? text.slice(0, 117).trimEnd() + '…' : text;
		excerpts.set(section, { source: source, text: text });
		return text;
	}

	function describe(section) {
		var native = section.kind === 'foreign';
		var linked = !native && (section.blockId > 0 || (section.blockSlug && !section.content.trim()));
		var type = native ? (section.typeLabel || section.label || 'Block') : 'Code section';
		if (!native && !linked && !section.content.trim()) {
			if (section.css.trim() && !section.js.trim()) type = 'CSS resource';
			if (section.js.trim() && !section.css.trim()) type = 'Script resource';
		}
		var sample = linked ? '' : excerpt(section);
		var title = (section.name || section.authorLabel || '').trim() || (linked && section.sourceName) || sample || (linked ? 'Library section' : type);
		var context = linked ? ['Linked', section.sourceName ? 'Source: ' + section.sourceName : 'Source title unavailable'] : [type];
		if (section.localCopy && !linked) context.push('Local copy');
		if (section.sectionHidden) context.push('Hidden from page');
		else if (section.collapsed) context.push('Hidden in preview');
		var glyph = section.sectionHidden || section.collapsed ? 'eye-off' : linked ? 'link' :
			native ? (/^core\/(heading|paragraph)$/.test(section.blockName) ? 'text-caption' : 'layout') :
				type === 'CSS resource' ? 'file-type-css' : 'code';
		return { title: title, context: context, glyph: glyph, search: [title, sample, type].concat(context).join(' ').toLowerCase() };
	}

	function mount(options) {
		var list = options.list;
		var sidebar = list.parentElement;
		var header = sidebar.querySelector('.md-pb-index-header');
		var selectedHeading = element('h2', 'md-pb-inspector-title');
		var selectedContext = element('p', 'md-pb-section-context');
		var live = element('div', 'pb-canvas-sr-only');
		live.setAttribute('role', 'status');
		var activeMenu = null;
		var focusAfter = null;
		var compact = win.matchMedia ? win.matchMedia('(max-width: 980px), (max-height: 700px)') : { matches: false };
		var count = options.count;
		count.setAttribute('aria-live', 'polite');
		var searchBar = element('div', 'md-pb-outline-search');
		searchBar.hidden = true;
		searchBar.id = 'pb-section-search';
		var search = element('input');
		search.type = 'search';
		search.placeholder = 'Find section';
		search.setAttribute('aria-label', 'Find section');
		search.setAttribute('aria-controls', 'pb-section-outline');
		list.id = 'pb-section-outline';
		search.addEventListener('input', function() { render(false); });
		searchBar.appendChild(search);
		function setSearch(open) {
			searchBar.hidden = !open;
			searchToggle.setAttribute('aria-expanded', String(open));
			if (open) search.focus();
			else {
				search.value = '';
				render(true);
				searchToggle.focus();
			}
		}
		var searchToggle = button('', 'md-pb-chrome-icon md-pb-outline-search-toggle', function() { setSearch(searchBar.hidden); });
		searchToggle.innerHTML = options.icon('search');
		searchToggle.title = 'Find section';
		searchToggle.setAttribute('aria-label', searchToggle.title);
		searchToggle.setAttribute('aria-controls', searchBar.id);
		searchToggle.setAttribute('aria-expanded', 'false');
		search.addEventListener('keydown', function(event) {
			if (event.key !== 'Escape') return;
			event.preventDefault();
			event.stopPropagation();
			setSearch(false);
		});
		var inspector = element('section', 'md-pb-outline-inspector');
		inspector.id = 'pb-section-inspector';
		inspector.setAttribute('aria-label', 'Section inspector');
		var outlineScroll = 0;
		var view = button('', 'md-pb-chrome-icon md-pb-outline-view', function() {
			var inspecting = !sidebar.classList.contains('is-inspecting');
			if (inspecting) outlineScroll = list.scrollTop;
			sidebar.classList.toggle('is-inspecting', inspecting);
			view.innerHTML = options.icon(inspecting ? 'layout-sidebar' : 'adjustments');
			view.title = inspecting ? 'Back to Sections' : 'Inspector';
			view.setAttribute('aria-label', view.title);
			view.setAttribute('aria-pressed', String(inspecting));
			if (!inspecting) {
				list.scrollTop = outlineScroll;
				focusSelected('select');
				reveal();
			}
		});
		view.innerHTML = options.icon('adjustments');
		view.title = 'Inspector';
		view.setAttribute('aria-label', view.title);
		view.setAttribute('aria-controls', inspector.id);
		view.setAttribute('aria-pressed', 'false');
		var separator = element('div', 'md-pb-outline-split');
		separator.setAttribute('role', 'separator');
		separator.setAttribute('aria-label', 'Resize Sections outline');
		separator.setAttribute('aria-orientation', 'horizontal');
		separator.setAttribute('aria-controls', list.id);
		separator.tabIndex = 0;
		var advanced = element('details', 'md-pb-outline-advanced');
		advanced.append(element('summary', '', 'Advanced'), options.meta);
		inspector.append(selectedHeading, selectedContext, options.inspector, advanced);
		list.before(searchBar);
		list.after(separator, inspector, live);
		header.querySelector('.md-pb-index-header-actions').append(searchToggle, view, options.addButton);
		options.addButton.classList.add('md-pb-outline-add', 'md-pb-chrome-icon');
		options.addButton.innerHTML = options.icon('plus');
		options.addButton.title = 'Add';
		options.addButton.setAttribute('aria-label', 'Add');
		options.tools.hidden = true;
		sidebar.classList.add('has-outline');
		list.setAttribute('aria-label', 'Sections in page order');

		// Without a stored height the outline sizes to its rows, up to about a
		// third of the sidebar (CSS). Dragging the separator sets the limit.
		var size = 0;
		var storageKey = 'gt-pb-outline-height-' + options.userId;
		try {
			var stored = Number(win.localStorage.getItem(storageKey));
			if (stored >= 68 && stored <= 640) size = stored;
		} catch (error) {}
		function resize(value, persist) {
			size = Math.max(68, Math.min(640, Math.round(value)));
			sidebar.style.setProperty('--pb-outline-height', size + 'px');
			separator.setAttribute('aria-valuemin', '68');
			separator.setAttribute('aria-valuemax', '640');
			separator.setAttribute('aria-valuenow', String(size));
			if (persist) try { win.localStorage.setItem(storageKey, String(size)); } catch (error) {}
		}
		if (size) resize(size, false);
		else {
			separator.setAttribute('aria-valuemin', '68');
			separator.setAttribute('aria-valuemax', '640');
		}

		// The sidebar's width, from its inner edge.
		var shell = sidebar.closest('.md-pb-shell');
		var widthKey = 'gt-pb-sidebar-width-' + options.userId;
		var widthHandle = element('div', 'md-pb-sidebar-resize');
		widthHandle.setAttribute('role', 'separator');
		widthHandle.setAttribute('aria-orientation', 'vertical');
		widthHandle.setAttribute('aria-label', 'Resize sidebar');
		widthHandle.setAttribute('aria-valuemin', '260');
		widthHandle.setAttribute('aria-valuemax', '560');
		widthHandle.tabIndex = 0;
		sidebar.appendChild(widthHandle);
		function sidebarWidth(value, persist) {
			if (!shell) return;
			var width = Math.max(260, Math.min(560, Math.round(value)));
			shell.style.setProperty('--pb-sidebar-user-width', width + 'px');
			widthHandle.setAttribute('aria-valuenow', String(width));
			if (persist) try { win.localStorage.setItem(widthKey, String(width)); } catch (error) {}
			win.dispatchEvent(new win.Event('resize'));
		}
		try {
			var storedWidth = Number(win.localStorage.getItem(widthKey));
			if (storedWidth >= 260 && storedWidth <= 560) sidebarWidth(storedWidth, false);
		} catch (error) {}
		var widthDrag = null;
		widthHandle.addEventListener('pointerdown', function(event) {
			if (event.button !== 0) return;
			widthDrag = { x: event.clientX, width: sidebar.getBoundingClientRect().width };
			widthHandle.classList.add('is-dragging');
			if (widthHandle.setPointerCapture) widthHandle.setPointerCapture(event.pointerId);
			event.preventDefault();
		});
		widthHandle.addEventListener('pointermove', function(event) {
			// The sidebar sits on the right: dragging left makes it wider.
			if (widthDrag) sidebarWidth(widthDrag.width + widthDrag.x - event.clientX, false);
		});
		['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function(type) {
			widthHandle.addEventListener(type, function() {
				if (!widthDrag) return;
				widthDrag = null;
				widthHandle.classList.remove('is-dragging');
				sidebarWidth(sidebar.getBoundingClientRect().width, true);
			});
		});
		widthHandle.addEventListener('keydown', function(event) {
			if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
			event.preventDefault();
			sidebarWidth(sidebar.getBoundingClientRect().width + (event.key === 'ArrowLeft' ? 16 : -16), true);
		});
		widthHandle.addEventListener('dblclick', function() {
			if (shell) shell.style.removeProperty('--pb-sidebar-user-width');
			try { win.localStorage.removeItem(widthKey); } catch (error) {}
			win.dispatchEvent(new win.Event('resize'));
		});
		separator.addEventListener('keydown', function(event) {
			if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
			event.preventDefault();
			var current = size || list.getBoundingClientRect().height || 300;
			resize(event.key === 'Home' ? 68 : event.key === 'End' ? 640 : current + (event.key === 'ArrowUp' ? -16 : 16), true);
		});
		var drag = null;
		separator.addEventListener('pointerdown', function(event) {
			if (event.button !== 0) return;
			drag = { y: event.clientY, height: list.getBoundingClientRect().height };
			if (separator.setPointerCapture) separator.setPointerCapture(event.pointerId);
			event.preventDefault();
		});
		separator.addEventListener('pointermove', function(event) { if (drag) resize(drag.height + event.clientY - drag.y, false); });
		['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function(type) {
			separator.addEventListener(type, function() { if (drag) { drag = null; resize(size, true); } });
		});

		function row(uid) {
			return Array.from(list.children).find(function(node) { return node.dataset.uid === uid; });
		}
		function reveal() {
			var item = row(options.activeUid());
			if (!item || !list.clientHeight) return;
			var bounds = list.getBoundingClientRect(), target = item.getBoundingClientRect();
			var top = bounds.top + list.clientTop;
			var bottom = top + list.clientHeight;
			if (target.top < top) list.scrollTop -= top - target.top;
			else if (target.bottom > bottom) list.scrollTop += target.bottom - bottom;
		}
		function focusSelected(control, uid) {
			var item = row(uid || options.activeUid());
			var focus = item && item.querySelector('[data-action="' + control + '"]');
			(focus || (sidebar.classList.contains('is-inspecting') && compact.matches ? view : searchToggle)).focus({ preventScroll: true });
		}
		function closeMenu(restore) {
			if (!activeMenu) return;
			var trigger = activeMenu.trigger;
			activeMenu.host.remove();
			activeMenu = null;
			trigger.setAttribute('aria-expanded', 'false');
			if (restore && trigger.isConnected) trigger.focus({ preventScroll: true });
		}
		function positionMenu() {
			if (!activeMenu) return;
			var panel = activeMenu.panel;
			var rect = activeMenu.trigger.getBoundingClientRect();
			var left = Math.max(8, Math.min(rect.right - panel.offsetWidth, win.innerWidth - panel.offsetWidth - 8));
			var top = Math.max(8, Math.min(rect.bottom + 4, win.innerHeight - panel.offsetHeight - 8));
			panel.style.left = left + 'px';
			panel.style.top = top + 'px';
		}
		function openMenu(trigger, uid, summary) {
			if (activeMenu && activeMenu.trigger === trigger) { closeMenu(true); return; }
			closeMenu(false);
			var host = element('div', 'md-pb-outline-menu-host');
			var root = host.attachShadow({ mode: 'open' });
			var styles = element('style', '', menuStyles);
			var panel = element('div', 'md-pb-outline-menu');
			panel.setAttribute('role', 'menu');
			panel.setAttribute('aria-label', 'More actions for ' + summary.title);
			options.actions(uid, summary).forEach(function(action) {
				if (action.separator) {
					var line = element('div', 'md-pb-outline-menu-rule');
					line.setAttribute('role', 'separator');
					panel.appendChild(line);
					return;
				}
				var item = button(action.label, action.danger ? 'is-destructive' : '', function() {
					closeMenu(false);
					if (action.rename) { rename(uid, summary); return; }
					focusAfter = { control: 'more' };
					action.run();
					if (focusAfter) { focusAfter = null; focusSelected('more', uid); }
				});
				item.setAttribute('role', 'menuitem');
				item.setAttribute('aria-label', action.label + ': ' + summary.title);
				item.tabIndex = -1;
				panel.appendChild(item);
			});
			root.append(styles, panel);
			doc.body.appendChild(host);
			activeMenu = { host: host, panel: panel, trigger: trigger };
			trigger.setAttribute('aria-expanded', 'true');
			positionMenu();
			var items = Array.from(panel.querySelectorAll('button'));
			if (items.length) items[0].focus({ preventScroll: true });
			panel.addEventListener('keydown', function(event) {
				if (event.key === 'Escape' || event.key === 'Tab') {
					if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
					closeMenu(true);
				} else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
					event.preventDefault();
					var from = items.indexOf(root.activeElement);
					var to = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
						: (from + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
					items[to].focus();
				}
			});
		}
		doc.addEventListener('pointerdown', function(event) {
			if (activeMenu && !activeMenu.host.contains(event.target) && !activeMenu.trigger.contains(event.target)) closeMenu(false);
		});
		win.addEventListener('resize', positionMenu);
		list.addEventListener('scroll', positionMenu, { passive: true });

		function rename(uid, summary) {
			var item = row(uid);
			if (!item) return;
			var name = item.querySelector('[data-action="select"]');
			var edit = element('input', 'md-pb-index-rename-input');
			edit.type = 'text';
			edit.value = summary.title;
			edit.maxLength = 160;
			edit.setAttribute('aria-label', 'Rename section: ' + summary.title);
			function finish(save) {
				if (!edit.isConnected) return;
				var value = edit.value.trim();
				edit.replaceWith(name);
				if (save && value && value !== summary.title) {
					focusAfter = { control: 'select', uid: uid };
					options.rename(uid, value);
					focusAfter = null;
				}
				focusSelected('select', uid);
			}
			edit.addEventListener('blur', function() { finish(true); });
			edit.addEventListener('keydown', function(event) {
				if (event.key !== 'Enter' && event.key !== 'Escape') return;
				event.preventDefault();
				event.stopPropagation();
				finish(event.key === 'Enter');
			});
			name.replaceWith(edit);
			edit.focus({ preventScroll: true });
			edit.select();
		}

		function render(revealSelection) {
			var previous = list.scrollTop;
			var priorControl = list.contains(doc.activeElement) && doc.activeElement.dataset.action;
			var active = options.activeUid();
			var sections = options.sections();
			var empty = options.isEmpty();
			var query = search.value.trim().toLowerCase();
			var rows = empty ? [] : sections.map(describe);
			var totals = new Map(), seen = new Map(), shown = 0;
			rows.forEach(function(summary) {
				var key = summary.title.toLowerCase();
				totals.set(key, (totals.get(key) || 0) + 1);
			});
			closeMenu(false);
			list.replaceChildren();
			rows.forEach(function(summary, index) {
				var section = sections[index], key = summary.title.toLowerCase();
				var occurrence = (seen.get(key) || 0) + 1;
				seen.set(key, occurrence);
				if (totals.get(key) > 1) summary.context.push('Occurrence ' + occurrence + ' of ' + totals.get(key));
				if (section.uid === active) {
					selectedHeading.textContent = summary.title;
					selectedContext.textContent = summary.context.join(' · ');
				}
				if (query && !summary.search.includes(query)) return;
				shown++;
				var item = element('li', 'md-pb-index-item');
				item.dataset.index = String(index);
				item.dataset.uid = section.uid;
				item.classList.toggle('is-selected', section.uid === active);
				var grip = element('span', 'md-pb-index-grip md-pb-outline-kind');
				grip.innerHTML = options.icon(summary.glyph) + options.icon('grip-vertical');
				grip.setAttribute('aria-hidden', 'true');
				var name = button('', 'md-pb-index-item-name', function() { options.select(section.uid); });
				var context = summary.context.join(' · ');
				name.appendChild(element('span', 'md-pb-section-title', summary.title));
				if (totals.get(key) > 1) {
					var position = element('span', 'md-pb-outline-occurrence', occurrence + '/' + totals.get(key));
					position.setAttribute('aria-hidden', 'true');
					name.appendChild(position);
				}
				name.dataset.action = 'select';
				name.dataset.index = String(index);
				name.title = summary.title + ' · ' + context;
				name.setAttribute('aria-label', summary.title + ', ' + context);
				if (section.uid === active) name.setAttribute('aria-current', 'true');
				var more = button('', 'md-pb-chrome-icon md-pb-outline-more', function() { openMenu(more, section.uid, summary); });
				more.innerHTML = options.icon('dots');
				more.dataset.action = 'more';
				more.setAttribute('aria-label', 'More actions for ' + name.title);
				more.title = 'More actions';
				more.setAttribute('aria-haspopup', 'menu');
				more.setAttribute('aria-expanded', 'false');
				item.append(grip, name, more);
				list.appendChild(item);
			});
			if (!shown) {
				var message = element('li', 'md-pb-outline-empty');
				message.appendChild(empty ? button('Add your first section', 'md-pb-button', options.add)
					: element('p', '', 'No sections match your search.'));
				if (!empty) message.appendChild(button('Clear search', 'md-pb-button', function() { search.value = ''; render(true); search.focus(); }));
				list.appendChild(message);
			}
			count.textContent = (query ? shown + ' of ' : '') + rows.length + (rows.length === 1 ? ' section' : ' sections');
			count.setAttribute('aria-label', count.textContent);
			if (empty) {
				selectedHeading.textContent = 'Section inspector';
				selectedContext.textContent = 'Add a section to start editing.';
			}
			sidebar.classList.toggle('is-filtered', !!query);
			list.scrollTop = previous;
			if (revealSelection) reveal();
			var refocus = focusAfter || (priorControl ? { control: priorControl } : null);
			if (refocus) { focusAfter = null; focusSelected(refocus.control, refocus.uid); }
		}

		return {
			render: render,
			reveal: reveal,
			filtered: function() { return !!search.value.trim(); },
			announce: function(value) { live.textContent = value; },
			focusSelection: function() {
				if (compact.matches && sidebar.classList.contains('is-inspecting')) view.click();
				else focusSelected('select');
			},
			isCompact: function() { return compact.matches; }
		};
	}

	win.gtPbSectionsNavigator = { mount: mount, describe: describe };
})();
