/**
 * Page Blocks Visual Builder Shell
 *
 * Frontend page builder for the GT Page Blocks Builder plugin.
 * Each section = one marketers-delight/page-block in post_content.
 *
 * @since 2.0.0
 */
(function() {
	'use strict';

	var config = window.mdPbBuilder || {};
	var previewDom = window.gtPbPreviewDom;
	var canvasEditor = null;
	// Element editing for code sections (builder-visual.js).
	var builderVisual = null;
	var navigatorPanel = null;
	var useNavigator = !!config.sectionsNavigator && !!window.gtPbSectionsNavigator;

	function icon(name) {
		return '<span class="gt-pb-ui-icon" data-icon="' + name + '" aria-hidden="true"></span>';
	}

	var app = document.getElementById('md-pb-builder-app');
	var state = {
		sections: [],
		selectedIndex: 0,
		dragIndex: null,
		editors: {},
		syncingEditors: false,
		previewTimer: null,
		hasCodeMirror: false,
		showCode: config.builderMode !== 'visual',
		visualMode: config.builderMode === 'visual',
		showPreview: true,
		previewLayout: config.themePreviewUrl ? 'theme' : 'content',
		showSidebar: true,
		previewViewport: 'desktop',
		activeEditorKey: 'html',
		rightPaneMode: 'css',
		bottomHeight: 360,
		resizeActive: false,
		resizePointerId: null,
		resizeStartY: 0,
		resizeStartHeight: 360,
		applyBusy: false,
		previewRequestId: 0,
		previewAssets: {
			styleUrls: [],
			inlineStyles: []
		},
		pageTemplate: config.postTemplate || 'default',
		// The server refuses a save that carries fewer blocks it cannot
		// rebuild than the page has. Deleting one on purpose has to be
		// distinguishable from dropping one by accident, so the builder
		// declares how many it removed rather than the server guessing.
		removedForeign: 0,
		pageTitle: config.postTitle || '',
		pageSlug: config.postSlug || '',
		aiOpen: false,
		aiMessages: [],
		aiSelection: '',
		aiSelectionEditor: null,
		aiBusy: false,
		aiXhr: null,
		aiModel: (config.aiDefaultModel || ''),
		aiIncludePage: false,
		aiAvailable: true,
		// Section and offset at the top of the canvas, kept across reloads.
		previewAnchor: null
	};
	var dom = {};

	if (!app) {
		return;
	}


	// -------------------------------------------------------------------------
	// Helpers
	// -------------------------------------------------------------------------

	var uidCounter = 0;

	/**
	 * Stable client-side identity for a section.
	 *
	 * Deliberately not a block attribute: nothing about it belongs in
	 * post_content. Undo, AI targeting and the preview all used the array
	 * index, which changes under reorder and delete - that is how an AI reply
	 * landed on the wrong section and how undo restored the wrong one.
	 */
	function mintUid() {
		uidCounter += 1;
		return 'pb-' + Date.now().toString(36) + uidCounter.toString(36) + Math.random().toString(36).slice(2, 6);
	}

	/**
	 * Index of a section by uid, or -1.
	 */
	function indexOfUid(uid) {
		if (typeof uid !== 'string' || !uid) return -1;
		for (var i = 0; i < state.sections.length; i++) {
			if (state.sections[i] && state.sections[i].uid === uid) return i;
		}
		return -1;
	}

	function createDefaultSection() {
		return {
			uid: mintUid(),
			name: '',
			// 'block'   — an editable Page Block.
			// 'foreign' — anything else on the page (core or third-party). The
			//             builder cannot edit these, but it shows them so the
			//             section list matches the real document, and it writes
			//             them back verbatim and in place on save.
			kind: 'block',
			blockName: '',
			label: '',
			serialized: '',
			rendered: '',
			// Non-zero blockId means the section renders a Page Blocks library
			// row; its own content/css/js are ignored by render_block().
			blockId: 0,
			blockSlug: '',
			respectConditions: false,
			nativeContent: false,
			content: '',
			css: '',
			js: '',
			jsLocation: 'footer',
			output: 'inline',
			cssOutput: '',
			cssDefer: false,
			format: false,
			phpExec: false,
			collapsed: false
		};
	}

	function normalizeSection(input) {
		var section = createDefaultSection();
		var source = input && typeof input === 'object' ? input : {};

		// Keep an incoming uid so identity survives a save response or a
		// restored draft; mint one for anything saved before 3.0.
		section.uid = typeof source.uid === 'string' && /^pb-[a-z0-9]+$/.test(source.uid) ? source.uid : mintUid();
		section.name = typeof source.name === 'string' ? source.name : '';
		section.kind = source.kind === 'foreign' ? 'foreign' : 'block';
		section.blockName = typeof source.blockName === 'string' ? source.blockName : '';
		section.label = typeof source.label === 'string' ? source.label : '';
		section.authorLabel = typeof source.authorLabel === 'string' ? source.authorLabel : '';
		section.typeLabel = typeof source.typeLabel === 'string' ? source.typeLabel : '';
		section.sourceId = Number.isInteger(source.sourceId) ? source.sourceId : undefined;
		section.sourceName = typeof source.sourceName === 'string' ? source.sourceName : '';
		section.sectionHidden = !!source.sectionHidden;
		section.localCopy = !!source.localCopy;
		section.placeholder = !!source.placeholder;
		// The original markup. This is what gets written back on save, so a
		// block the builder cannot edit round-trips byte for byte.
		section.serialized = typeof source.serialized === 'string' ? source.serialized : '';
		// Server-rendered output, used so the preview shows the whole page
		// rather than only the parts the builder can edit.
		section.rendered = typeof source.rendered === 'string' ? source.rendered : '';
		section.blockId = Math.max(0, parseInt(source.blockId, 10) || 0);
		section.blockSlug = typeof source.blockSlug === 'string' ? source.blockSlug : '';
		section.respectConditions = !!source.respectConditions;
		section.nativeContent = !!source.nativeContent;
		section.content = typeof source.content === 'string' ? source.content : '';
		section.css = typeof source.css === 'string' ? source.css : '';
		section.js = typeof source.js === 'string' ? source.js : '';
		section.jsLocation = source.jsLocation === 'inline' ? 'inline' : 'footer';
		section.output = source.output === 'file' ? 'file' : 'inline';
		section.cssOutput = source.cssOutput === 'file' || source.cssOutput === 'inline'
			? source.cssOutput : (source.output === 'file' ? 'file' : '');
		section.cssDefer = !!source.cssDefer;
		section.format = !!source.format;
		section.phpExec = !!source.phpExec;
		// Opaque compatibility data; only the native editor can convert it.
		section.visualData = source.visualData && Object.keys(source.visualData).length ? JSON.parse(JSON.stringify(source.visualData)) : null;
		section.collapsed = !!source.collapsed;

		return section;
	}

	function sanitizeSections(input) {
		if (Array.isArray(input) && input.length) return input.map(normalizeSection);
		return [normalizeSection({ placeholder: true })];
	}

	function getSectionDisplayName(section, index) {
		if (useNavigator && section) return window.gtPbSectionsNavigator.describe(section).title;
		if (section && section.kind === 'foreign') {
			return section.label || section.blockName || 'Block';
		}
		if (section && section.name && section.name.trim()) {
			return section.name.trim();
		}
		return inferSectionName(section ? section.content : '', index);
	}

	/** "HTML", "HTML and CSS", "HTML, CSS and JS". */
	function formatFieldList(fields) {
		var names = fields.map(function(f) { return f.toUpperCase(); }).filter(function(name, i, all) {
			return all.indexOf(name) === i;
		});

		if (names.length < 2) {
			return names[0] || '';
		}

		return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
	}

	function isForeign(section) {
		return !!(section && section.kind === 'foreign');
	}

	function isLinked(section) {
		return !!(section && section.kind !== 'foreign' && (section.blockId > 0 || (section.blockSlug && !String(section.content || '').trim())));
	}

	// A section is addressed by the id on its outermost element. Where the
	// author did not write one, the builder adds one of these so the section
	// has a stable handle for CSS, anchors and the preview.
	var GENERATED_ID_PREFIX  = 'pb-';
	var GENERATED_ID_PATTERN = /^pb-[a-z0-9]{8}$/;

	// The first opening tag, with an attribute run that tolerates a ">" inside
	// a quoted value. Leading comments and whitespace are skipped so a section
	// that opens with a note still resolves to its real root element.
	var ROOT_TAG_PATTERN = /^\s*(?:<!--[\s\S]*?-->\s*)*<([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/;

	function generateSectionId() {
		var uid = '';
		while (uid.length < 8) {
			uid += Math.random().toString(36).slice(2);
		}
		return GENERATED_ID_PREFIX + uid.slice(0, 8);
	}

	function isGeneratedId(value) {
		return GENERATED_ID_PATTERN.test(String(value || ''));
	}

	/**
	 * Describe a section's outermost element without parsing the document.
	 *
	 * Round-tripping the markup through DOMParser would reformat everything
	 * the author wrote — quote style, self-closing tags, indentation — so this
	 * reads and edits the opening tag as text instead.
	 *
	 * @param {string} content Section HTML.
	 * @return {?{tag:string,id:string,hasId:boolean,insertAt:number}}
	 */
	function readRootTag(content) {
		var source = String(content || '');
		var match  = ROOT_TAG_PATTERN.exec(source);

		if (!match) {
			return null;
		}

		var attrs   = match[2] || '';
		var idMatch = /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/.exec(attrs);
		var id      = idMatch ? (idMatch[1] || idMatch[2] || idMatch[3] || '') : '';

		return {
			tag: match[1],
			id: id,
			hasId: !!idMatch,
			insertAt: source.indexOf('<' + match[1], match.index) + 1 + match[1].length
		};
	}

	/**
	 * Give a section's root element an id if it has none.
	 *
	 * An id the author wrote is left exactly as it is — this only fills the
	 * gap. Foreign and linked sections are skipped: the builder does not own
	 * their markup.
	 *
	 * @return {boolean} Whether the content changed.
	 */
	function ensureSectionRootId(section) {
		if (useNavigator || !section || isForeign(section) || isLinked(section) || section.visualData || section.nativeContent) {
			return false;
		}

		var root = readRootTag(section.content);
		if (!root || root.hasId) {
			return false;
		}

		var content = String(section.content || '');
		section.content = content.slice(0, root.insertAt) +
			' id="' + generateSectionId() + '"' +
			content.slice(root.insertAt);

		return true;
	}

	var rootIdTimer = null;

	/**
	 * Fill in the current section's root id and show the result.
	 *
	 * Runs when typing settles and again when the editor loses focus, so the
	 * author watches the id land in their own markup instead of finding it
	 * there after a save. The caret is put back where it was: the id is
	 * inserted into the opening tag, which shifts everything after it.
	 */
	function commitRootIdForCurrentSection() {
		var section = getCurrentSection();

		if (!section) {
			return;
		}

		var before = String(section.content || '');
		var root   = readRootTag(before);

		if (!ensureSectionRootId(section)) {
			return;
		}

		var added  = section.content.length - before.length;
		var editor = state.editors.html && state.editors.html.codemirror;

		state.syncingEditors = true;

		if (editor) {
			var caret = editor.indexFromPos(editor.getCursor());
			editor.setValue(section.content);
			if (root && caret > root.insertAt) {
				caret += added;
			}
			editor.setCursor(editor.posFromIndex(caret));
		} else if (dom.textareaHtml) {
			var start = dom.textareaHtml.selectionStart;
			var end   = dom.textareaHtml.selectionEnd;
			dom.textareaHtml.value = section.content;
			if (root && start > root.insertAt) {
				start += added;
				end += added;
			}
			dom.textareaHtml.setSelectionRange(start, end);
		}

		state.syncingEditors = false;

		renderIndexList();
		renderActiveSectionMeta();
		queuePreviewRender(0, true);
		queueAutosave();
	}

	/**
	 * Wait for the markup to stop moving before touching it.
	 *
	 * Half-typed markup has no complete opening tag for readRootTag to match,
	 * so an early run is a no-op rather than a wrong edit — but waiting keeps
	 * the editor from rewriting itself under an active cursor.
	 */
	function queueRootIdCommit() {
		if (rootIdTimer) {
			window.clearTimeout(rootIdTimer);
		}

		rootIdTimer = window.setTimeout(function() {
			rootIdTimer = null;
			commitRootIdForCurrentSection();
		}, 1200);
	}

	function ensureAllSectionRootIds() {
		var changed = false;

		state.sections.forEach(function(section) {
			if (ensureSectionRootId(section)) {
				changed = true;
			}
		});

		return changed;
	}

	/** The words in a section, with the markup taken out. */
	function textFromHtml(content) {
		try {
			var doc = new window.DOMParser().parseFromString(String(content || ''), 'text/html');
			return (doc.body ? doc.body.textContent || '' : '').replace(/\s+/g, ' ').trim();
		} catch (error) {
			return '';
		}
	}

	function inferSectionName(content, index) {
		if (typeof content !== 'string' || !content.trim()) {
			return 'Section ' + (index + 1);
		}

		var root = readRootTag(content);

		// An id the author chose is the best name there is. A generated one is
		// noise, so those sections are named after what they say instead.
		if (root && root.id && !isGeneratedId(root.id)) {
			return root.id;
		}

		var text = textFromHtml(content);
		if (text) {
			return text.slice(0, 10);
		}

		try {
			var doc = new window.DOMParser().parseFromString(content, 'text/html');
			var sectionWithId = doc.querySelector('section[id]');
			if (sectionWithId && sectionWithId.id && !isGeneratedId(sectionWithId.id)) {
				return sectionWithId.id;
			}
		} catch (error) {
			return 'Section ' + (index + 1);
		}

		return 'Section ' + (index + 1);
	}

	function getCurrentSection() {
		return state.sections[state.selectedIndex] || null;
	}

	function clampSelectedIndex() {
		if (!state.sections.length) {
			state.selectedIndex = 0;
			return;
		}

		if (state.selectedIndex < 0) {
			state.selectedIndex = 0;
		}

		if (state.selectedIndex >= state.sections.length) {
			state.selectedIndex = state.sections.length - 1;
		}
	}

	function escapeHtml(value) {
		return String(value)
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;');
	}

	function escapeAttribute(value) {
		return String(value)
			.replace(/&/g, '&amp;')
			.replace(/"/g, '&quot;');
	}

	function escapeClosingTag(content, tagName) {
		// Not used for srcdoc anymore — scripts injected post-load
		var pattern = new RegExp('</' + tagName, 'gi');
		return String(content).replace(pattern, '<' + String.fromCharCode(92) + '/' + tagName);
	}


	// -------------------------------------------------------------------------
	// Autosave
	// -------------------------------------------------------------------------

	// Versioned, and scoped per user as well as per post: a shared login on one
	// machine otherwise offers one person another's unsaved work.
	var DRAFT_VERSION = 3;
	var AUTOSAVE_KEY = 'md_pb_draft_' + (config.postId || 0) + '_u' + (config.userId || 0);
	var AUTOSAVE_INTERVAL = 5000;
	var autosaveTimer = null;
	var savedDocument = '';
	var documentDirty = false;
	var draftMissingBaseline = false;
	var draftConflict = false;
	var DRAFT_RECOVERY_HELP = 'This draft comes from an older editor. To protect newer changes, Save is paused. Export the draft in Page settings, then reload the saved page to review and import it.';
	var DRAFT_CONFLICT_HELP = 'A newer version of this page has been saved. Export your draft in Page settings, then reload the page to review and combine your changes.';

	function documentFingerprint(sections, title, slug, template) {
		return JSON.stringify([getApplyPayloadSections(sections).map(function(section) {
			delete section.uid;
			// These labels describe foreign rows; only their markup is saved.
			if (section.kind === 'foreign') { delete section.label; delete section.blockName; }
			return section;
		}), title, slug, template]);
	}

	function currentDocumentFingerprint() {
		return documentFingerprint(state.sections, state.pageTitle, state.pageSlug, state.pageTemplate);
	}

	var serverBaseline = null;
	var draftNoticeDismissed = false;

	function draftRecoveryMessage() {
		if (draftMissingBaseline) return DRAFT_RECOVERY_HELP;
		// The notice above the canvas carries the details and the actions.
		if (draftConflict) return draftNoticeDismissed ? 'Unsaved changes · based on an older version of this page' : 'A newer version of this page has been saved since this draft.';
		return '';
	}

	function draftMatchesSaved(draft) {
		try {
			return documentFingerprint(sanitizeSections(draft.sections),
				typeof draft.pageTitle === 'string' ? draft.pageTitle : state.pageTitle,
				typeof draft.pageSlug === 'string' ? draft.pageSlug : state.pageSlug,
				typeof draft.pageTemplate === 'string' ? draft.pageTemplate : state.pageTemplate) === savedDocument;
		} catch (error) {
			return false;
		}
	}

	/** Go back to the saved page and forget the recovered draft. */
	function discardRecoveredDraft() {
		if (!window.confirm('Discard the recovered draft and load the saved page? The draft cannot be recovered afterwards. Export it first from Page settings if you may need it.')) return;
		clearAutosaveDraft();
		draftConflict = false;
		draftMissingBaseline = false;
		draftNoticeDismissed = false;
		if (serverBaseline) {
			config.contentHash = serverBaseline.contentHash;
			config.metadataHash = serverBaseline.metadataHash;
		}
		state.pageTitle = config.postTitle || '';
		state.pageSlug = config.postSlug || '';
		state.pageTemplate = config.postTemplate || 'default';
		state.removedForeign = 0;
		history.undo.length = 0;
		history.redo.length = 0;
		hydrateSections(Array.isArray(config.initialSections) ? config.initialSections : []);
		savedDocument = currentDocumentFingerprint();
		documentDirty = false;
		updateHistoryButtons();
		renderDraftNotice();
		if (dom.saveStatus) { dom.saveStatus.textContent = 'All changes saved'; dom.saveStatus.removeAttribute('data-error'); }
	}

	/** Conflict details with a way out, instead of a permanent red status. */
	function renderDraftNotice() {
		if (!dom.shell) return;
		var notice = dom.shell.querySelector('.md-pb-draft-notice');
		var message = draftMissingBaseline ? DRAFT_RECOVERY_HELP : draftConflict && !draftNoticeDismissed ? DRAFT_CONFLICT_HELP : '';
		if (!message) { if (notice) notice.remove(); return; }
		if (!notice) {
			notice = document.createElement('div');
			notice.className = 'md-pb-draft-notice';
			notice.setAttribute('role', 'alert');
			notice.innerHTML = '<p></p><div class="md-pb-draft-notice-actions">' +
				'<button type="button" class="md-pb-button" data-role="draft-export">Export draft</button>' +
				'<button type="button" class="md-pb-button" data-role="draft-discard">Discard draft</button>' +
				'<button type="button" class="md-pb-icon-btn" data-role="draft-dismiss" aria-label="Dismiss this message" title="Dismiss">' + icon('x') + '</button></div>';
			notice.querySelector('[data-role="draft-export"]').addEventListener('click', function() { exportSections(); });
			notice.querySelector('[data-role="draft-discard"]').addEventListener('click', discardRecoveredDraft);
			notice.querySelector('[data-role="draft-dismiss"]').addEventListener('click', function() {
				draftNoticeDismissed = true;
				renderDraftNotice();
				if (dom.saveStatus && draftConflict) dom.saveStatus.textContent = draftRecoveryMessage();
			});
			var canvas = dom.canvasWrap || dom.shell;
			canvas.insertBefore(notice, canvas.firstChild);
		}
		notice.querySelector('p').textContent = message;
		notice.querySelector('[data-role="draft-dismiss"]').hidden = draftMissingBaseline;
	}

	function getAutosaveDraft() {
		try {
			var raw = window.localStorage.getItem(AUTOSAVE_KEY);
			if (!raw) {
				return null;
			}
			var data = JSON.parse(raw);

			// A draft written before 3.0 has no uid on any section and a
			// foreign-row shape that is missing `rendered`. Half-restoring that
			// produces a builder whose preview has lost every core block, so
			// discard it rather than pretend it can be recovered.
			if (data && data.version !== DRAFT_VERSION) {
				window.localStorage.removeItem(AUTOSAVE_KEY);
				return null;
			}

			if (data && Array.isArray(data.sections) && data.sections.length) {
				return data;
			}
		} catch (error) {
			// corrupted draft
		}
		return null;
	}

	/**
	 * A crash draft is not a save payload.
	 *
	 * getApplyPayloadSections() deliberately strips a foreign row down to its
	 * markup, because that is all the server needs. Restoring from that leaves
	 * the builder with no `rendered` output for those rows, so the recovered
	 * preview is missing every core block, and no `collapsed` state. The draft
	 * keeps the whole client-side shape instead.
	 */
	function getAutosaveDraftSections() {
		return state.sections.map(function(section) {
			var n = normalizeSection(section);
			return {
				uid: n.uid,
				kind: n.kind,
				name: n.name,
				blockName: n.blockName,
				label: n.label,
				authorLabel: n.authorLabel,
				typeLabel: n.typeLabel,
				sourceName: n.sourceName,
				sourceId: n.sourceId,
				sectionHidden: n.sectionHidden,
				localCopy: n.localCopy,
				placeholder: n.placeholder,
				serialized: n.serialized,
				rendered: n.rendered,
				blockId: n.blockId,
				blockSlug: n.blockSlug,
				respectConditions: n.respectConditions,
				nativeContent: n.nativeContent,
				content: n.content,
				css: n.css,
				js: n.js,
				jsLocation: n.jsLocation,
				output: n.output,
				cssOutput: n.cssOutput,
				cssDefer: n.cssDefer,
				format: n.format,
				phpExec: n.phpExec,
				visualData: n.visualData,
				collapsed: n.collapsed
			};
		});
	}

	function saveAutosaveDraft() {
		try {
			window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({
				version: DRAFT_VERSION,
				// Keep the page revision this draft actually started from. A
				// freshly loaded hash would approve overwriting newer edits.
				contentHash: draftMissingBaseline ? null : config.contentHash || null,
				metadataHash: draftMissingBaseline ? null : config.metadataHash || null,
				sections: getAutosaveDraftSections(),
				pageTitle: state.pageTitle,
				pageSlug: state.pageSlug,
				pageTemplate: state.pageTemplate,
				removedForeign: state.removedForeign,
				timestamp: Date.now()
			}));
		} catch (error) {
			// storage full or unavailable
		}
	}

	function clearAutosaveDraft() {
		try {
			window.localStorage.removeItem(AUTOSAVE_KEY);
		} catch (error) {
			// no-op
		}

		// Clear pending autosave timer so beforeunload won't warn
		if (autosaveTimer) {
			window.clearTimeout(autosaveTimer);
			autosaveTimer = null;
		}
	}

	function queueAutosave() {
		documentDirty = draftMissingBaseline || draftConflict || currentDocumentFingerprint() !== savedDocument;
		if (!documentDirty) {
			clearAutosaveDraft();
			if (dom.saveStatus && !state.applyBusy) { dom.saveStatus.textContent = 'All changes saved'; dom.saveStatus.removeAttribute('data-error'); }
			return;
		}
		if (dom.saveStatus && !state.applyBusy) {
			dom.saveStatus.textContent = draftRecoveryMessage() || 'Unsaved changes';
			if (draftRecoveryMessage()) dom.saveStatus.setAttribute('data-error','true');
			else dom.saveStatus.removeAttribute('data-error');
		}
		renderDraftNotice();
		if (autosaveTimer) {
			window.clearTimeout(autosaveTimer);
		}
		autosaveTimer = window.setTimeout(saveAutosaveDraft, AUTOSAVE_INTERVAL);
	}


	// -------------------------------------------------------------------------
	// Preview
	// -------------------------------------------------------------------------

	function needsServerPreview() {
		if (state.previewLayout !== 'content' || config.previewRequiresServer || state.visualMode) return true;
		if (!Array.isArray(state.sections) || !state.sections.length) {
			return false;
		}

		return state.sections.some(function(section) {
			return !!(section && !section.collapsed && !section.sectionHidden &&
				(isLinked(section) || section.phpExec || section.format || section.nativeContent || (section.kind === 'foreign' && /^core\//.test(section.blockName))));
		});
	}

	function requestServerPreview(sections) {
		if (!config.previewEndpoint || !config.postId || !config.previewNonce) {
			return window.Promise.reject(new Error('Missing preview endpoint configuration.'));
		}

		var form = new window.URLSearchParams();
		form.set('action', config.previewAction || 'md_pb_builder_preview');
		form.set('post_id', String(config.postId || 0));
		form.set('pb_nonce', String(config.previewNonce || ''));
		form.set('sections', JSON.stringify(Array.isArray(sections) ? sections : []));

		return window.fetch(config.previewEndpoint, {
			method: 'POST',
			credentials: 'same-origin',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
			},
			body: form.toString()
		}).then(function(response) {
			return response.json().catch(function() {
				throw new Error('Invalid preview response.');
			});
		}).then(function(payload) {
			if (!payload || !payload.success || !payload.data || typeof payload.data !== 'object') {
				throw new Error('Preview response failed.');
			}
			return payload.data;
		});
	}

	function requestThemeDocument(sections) {
		var form = new window.URLSearchParams();
		form.set('post_id', String(config.postId));
		form.set('pb_nonce', config.previewNonce);
		form.set('sections', JSON.stringify(sections));
		form.set('template', state.pageTemplate || '');
		form.set('title', state.pageTitle || '');
		return window.fetch(config.themePreviewUrl, {
			method: 'POST', credentials: 'same-origin', redirect: 'error', body: form
		}).then(function(response) {
			if (!response.ok || response.headers.get('X-GT-PBB-Document') !== '1') throw new Error('Theme preview did not render.');
			return response.text();
		}).then(function(html) {
			var head = /<head(?:\s[^>]*)?>/i;
			if (!head.test(html)) throw new Error('Theme preview has no document head.');
			var base = '<base href="' + escapeAttribute(config.previewBaseUrl) + '">';
			return html.replace(head, function(tag) { return tag + base; });
		});
	}

	function mountThemeCanvas(frameWindow) {
		var doc = frameWindow.document;
		previewDom.prepareStaticThemeLayout(doc);
		// Suppress theme links and forms while editing. The interaction mode runs them separately.
		doc.addEventListener('click', function(event) {
			var target = event.target.closest && event.target.closest('a,button');
			if (target && !target.closest('.pb-canvas-tools')) event.preventDefault();
		}, true);
		doc.addEventListener('submit', function(event) { event.preventDefault(); });
		var style = doc.createElement('style');
		style.textContent = '[data-pb-editable-hover]{outline:1px dashed #3858e9;cursor:text}[contenteditable="true"]{outline:2px solid #3858e9}';
		doc.head.appendChild(style);
		legacyPreviewText(frameWindow, handlePreviewMessage);
		if (window.gtPbCanvasBridge && window.gtPbCanvasLayout) {
			frameWindow.gtPbCanvasLayout = window.gtPbCanvasLayout;
			window.gtPbCanvasBridge.mount(config.icons, state.visualMode, frameWindow, handlePreviewMessage);
		}
	}

	function collectPreviewAssets() {
		var styleUrls = [];
		var inlineStyles = config.previewGlobalCss ? [config.previewGlobalCss] : [];

		// Use previewCssUrl from dropin's compiled CSS endpoint
		if (config.previewCssUrl) {
			styleUrls.push(config.previewCssUrl);
		}

		// Also include explicitly passed theme style URLs
		if (Array.isArray(config.themeStyleUrls)) {
			config.themeStyleUrls.forEach(function(url) {
				if (url && styleUrls.indexOf(url) === -1) {
					styleUrls.push(url);
				}
			});
		}

		state.previewAssets = {
			styleUrls: styleUrls,
			inlineStyles: inlineStyles
		};
	}

	function handlePreviewMessage(data) {
		if (data && /^pb_canvas_/.test(data.type || '') && canvasEditor) { canvasEditor.handleMessage(data); return; }

		if (data && 'md_pb_section_focus' === data.type) {
			// Code sections that can be edited element by element keep the
			// current mode instead of jumping to Code.
			selectSectionFromPreview(indexOfUid(data.sectionUid), !!(builderVisual && builderVisual.isEditable(data.sectionUid)));
			return;
		}

		if (!data || data.type !== 'md_pb_inline_edit') {
			return;
		}

		// Resolve by uid, not by the index the preview happened to hold: a
		// reorder between render and edit would otherwise apply the edit to
		// whichever section moved into that slot.
		var idx = indexOfUid(data.sectionUid);

		if (typeof idx !== 'number' || idx < 0 || idx >= state.sections.length) {
			return;
		}

		var section = state.sections[idx];
		if (!section || !section.content || section.kind === 'foreign' || section.blockId) {
			return;
		}

		// Replace only the selected source range. Serializing the fragment
		// would add closing tags that belong to a later section.
		var updatedHtml = previewDom.replaceInnerHtml(section.content, data, document);
		if (updatedHtml !== null) {
			if (updatedHtml === section.content) return;
			// The first keystroke of an inline edit is an undo step; the rest
			// of the same edit joins it.
			checkpoint('inline:' + section.uid);
			section.content = updatedHtml;
			// Sync to CodeMirror if this is the selected section
			if (idx === state.selectedIndex) {
				if (state.hasCodeMirror && state.editors.html) {
					state.syncingEditors = true;
					setEditorValue(state.editors.html, section.content);
					state.syncingEditors = false;
				} else if (dom.textareaHtml) {
					dom.textareaHtml.value = section.content;
				}
			}

			renderIndexList();
			queueAutosave();
			// Don't re-render preview — we edited it in-place. The canvas
			// tools must learn that the frame already shows this source, or
			// their next selection reports that the preview changed.
			markPreviewCurrent();
		} else {
			queuePreviewRender(0, true);
			window.alert('This text could not be matched to its source. Edit it in the HTML panel instead.');
		}
	}

	function legacyPreviewText(window, receive) {
		var document = window.document;
		var tags = 'h1,h2,h3,h4,h5,h6,p,li,td,th,figcaption,blockquote,label,cite,dt,dd,summary,a';
		var editing = null, original = '', start = '';
		function send(data) {
			if (receive) receive(data);
			else window.parent.postMessage(data, '*');
		}
		function section(node) {
			if (node && node.nodeType === 3) node = node.parentElement;
			return node && node.closest && node.closest('[data-pb-section]');
		}
		function focus(node) {
			var owner = section(node);
			if (owner) send({ type: 'md_pb_section_focus', sectionUid: owner.dataset.pbSection });
		}
		function text(node) {
			var element = node.closest && node.closest(tags);
			return element && section(element) ? element : null;
		}
		function sync(element, final) {
			if (!element || element !== editing) return;
			// Typing a trailing space makes the browser insert &nbsp; so the
			// space stays visible. Keep the authored plain space once the edit
			// is done, unless the source already ended that way.
			if (final && /&nbsp;$/.test(element.innerHTML) && !/&nbsp;$/.test(start)) element.innerHTML = element.innerHTML.replace(/&nbsp;$/, ' ');
			if (element.innerHTML === original) return;
			var owner = section(element), path = [], node = element;
			while (owner && node !== owner) {
				path.unshift(Array.prototype.indexOf.call(node.parentElement.children, node));
				node = node.parentElement;
			}
			if (owner) {
				path.unshift(Number(owner.dataset.pbRootIndex));
				send({
					type: 'md_pb_inline_edit', sectionUid: owner.dataset.pbSection,
					tagName: element.localName, oldHtml: original, newHtml: element.innerHTML, path: path
				});
			}
			original = element.innerHTML;
		}
		document.addEventListener('pointerdown', function(event) { focus(event.target); }, true);
		document.addEventListener('focusin', function(event) { focus(event.target); }, true);
		document.addEventListener('selectionchange', function() { var selection = document.getSelection(); if (selection) focus(selection.anchorNode); });
		document.addEventListener('mouseover', function(event) {
			var element = text(event.target);
			if (element && element !== editing) element.setAttribute('data-pb-editable-hover', '');
		});
		document.addEventListener('mouseout', function(event) {
			var element = text(event.target);
			if (element) element.removeAttribute('data-pb-editable-hover');
		});
		document.addEventListener('click', function(event) {
			var element = text(event.target);
			if (window.__pbCanvasVisual || window.__pbCanvasWorkspaceVisual || !element || element === editing ||
				element.closest('[data-pb-foreign],[data-pb-linked],[data-pb-v-id]') ||
				element.querySelector('div,section,article,ul,ol,table,form,header,footer,nav,aside')) return;
			event.preventDefault();
			event.stopPropagation();
			element.removeAttribute('data-pb-editable-hover');
			element.contentEditable = 'true';
			editing = element;
			original = start = element.innerHTML;
			showHint(element);
			element.focus();
			var range = document.createRange(), selection = window.getSelection();
			range.selectNodeContents(element);
			selection.removeAllRanges();
			selection.addRange(range);
		}, true);
		document.addEventListener('input', function(event) { sync(event.target); });
		document.addEventListener('focusout', function(event) {
			if (event.target !== editing) return;
			sync(editing, true);
			editing.contentEditable = 'false';
			editing = null;
			hideHint();
		});
		// Tells the editor how to keep or cancel a text edit.
		var hint = null;
		function showHint(element) {
			if (!hint) {
				hint = document.createElement('div');
				hint.setAttribute('role', 'status');
				hint.textContent = 'Enter or click away to keep · Esc to cancel';
				hint.style.cssText = 'position:fixed;z-index:2147483000;padding:3px 8px;border-radius:4px;background:#1e1e1e;color:#fff;font:12px/1.4 -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;pointer-events:none;white-space:nowrap';
				document.body.appendChild(hint);
			}
			var rect = element.getBoundingClientRect();
			hint.hidden = false;
			hint.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 300)) + 'px';
			hint.style.top = (rect.bottom + 6 + 24 > window.innerHeight ? Math.max(8, rect.top - 30) : rect.bottom + 6) + 'px';
		}
		function hideHint() { if (hint) hint.hidden = true; }
		document.addEventListener('keydown', function(event) {
			if (!editing || event.isComposing) return;
			if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); editing.blur(); }
			if (event.key === 'Escape') { editing.innerHTML = start; sync(editing); editing.blur(); }
		});
	}

	function buildPreviewDoc(renderedData) {
		var html = [];
		var css = [];
		var inlineJs = [];
		var footerJs = [];

		state.sections.forEach(function(section, i) {
			if (section.collapsed || section.sectionHidden) {
				return;
			}

			if (section.kind === 'foreign') {
				// Rendered server-side and inert here. Included so the preview
				// is the actual page, not just its editable parts.
				html.push(previewDom.sectionHtml(section.rendered || '', section));
				return;
			}

			html.push(previewDom.sectionHtml(section.content || '', section));

			if (section.css) {
				css.push(section.css);
			}

			if (section.js) {
				if (section.jsLocation === 'inline') {
					inlineJs.push(section.js);
				} else {
					footerJs.push(section.js);
				}
			}
		});

		var themeStyleLinks = state.previewAssets.styleUrls
			.map(function(url) {
				return '<link rel="stylesheet" href="' + escapeAttribute(url) + '">';
			})
			.join('');

		var themeInlineStyles = state.previewAssets.inlineStyles
			.map(function(style) {
				return '<style>' + escapeClosingTag(style, 'style') + '</style>';
			})
			.join('');

		var rendered = renderedData && typeof renderedData === 'object' ? renderedData : {};
		var htmlOutput = typeof rendered.html === 'string' ? rendered.html : html.join('\n');
		var cssOutput = typeof rendered.css === 'string' ? rendered.css : css.join('\n');
		var inlineJsOutput = typeof rendered.jsInline === 'string' ? rendered.jsInline : inlineJs.join(';\n');
		var footerJsOutput = typeof rendered.jsFooter === 'string' ? rendered.jsFooter : footerJs.join(';\n');

		var customCssTag = '<style id="md-pb-section-css">' + escapeClosingTag(cssOutput, 'style') + '</style>';

		// Preview injection from theme/plugins
		var injection = config.previewInjection && typeof config.previewInjection === 'object'
			? config.previewInjection : {};
		var injectedCssTag = injection.css
			? '<style>' + injection.css + '</style>'
			: '';

		var inlineEditCss = '<style>[contenteditable="true"]{outline:2px solid rgba(99,179,237,0.6);outline-offset:2px;border-radius:2px;min-height:1em;}[data-pb-editable-hover]{outline:1px dashed rgba(99,179,237,0.3);outline-offset:1px;border-radius:2px;cursor:text;}</style>';

		// Build HTML (no <script> tags — scripts injected post-load to avoid srcdoc parsing issues)
		// The preview canvas, before anything else can paint it.
		//
		// The theme's dark mode is attribute-driven and that attribute is not
		// set inside the frame, so the theme supplies its light-mode text. But
		// an iframe with a transparent body takes the OS colour scheme for its
		// canvas, so an author on a dark desktop got near-black text on a
		// near-black page. Pinning the scheme keeps the preview showing what a
		// visitor sees; a theme that paints its own background still wins,
		// because this comes first.
		var canvasCss = '<style>html{color-scheme:light;background:#fff;}body{background:#fff;}</style>';
		var bodyClasses = Array.isArray(config.previewBodyClasses) ? config.previewBodyClasses : config.previewBodyClasses && typeof config.previewBodyClasses === 'object' ? Object.values(config.previewBodyClasses) : typeof config.previewBodyClasses === 'string' ? config.previewBodyClasses.split(/\s+/) : [];
		var contentLayout=config.previewLayouts && config.previewLayouts[state.pageTemplate],layoutOpen='',layoutClose='',layoutCss='';
		if (contentLayout && contentLayout.className) { layoutOpen='<div class="' + escapeAttribute(contentLayout.className) + '">';layoutClose='</div>';layoutCss='<style>' + escapeClosingTag(contentLayout.css || '','style') + '</style>'; }

		var docHtml = '<!doctype html>' +
			'<html ' + (config.previewLanguageAttributes || '') + '><head><meta charset="utf-8">' +
			(config.previewBaseUrl ? '<base href="' + escapeAttribute(config.previewBaseUrl) + '">' : '') +
			'<meta name="viewport" content="width=device-width, initial-scale=1">' +
			canvasCss +
			themeStyleLinks +
			themeInlineStyles +
			(injection.headHtml || '') +
			injectedCssTag +
			customCssTag +
			inlineEditCss +
			layoutCss +
			'</head><body class="' + escapeAttribute(bodyClasses.filter(function(c) { return typeof c === 'string'; }).join(' ')) + '">' +
			(injection.bodyStartHtml || '') +
			layoutOpen + htmlOutput + layoutClose +
			(injection.bodyEndHtml || '') +
			'</body></html>';

		// Collect all JS to inject after iframe loads
		var scripts = [];
		if (injection.jsHead) scripts.push(injection.jsHead);
		if (inlineJsOutput) scripts.push(inlineJsOutput);
		if (footerJsOutput) scripts.push(footerJsOutput);
		if (injection.jsFooter) scripts.push(injection.jsFooter);
		// Reveal content that waits for a theme's scroll observer. The builder
		// preview loads the theme's stylesheets but not its scripts, so a
		// section built on the .reveal / .visible idiom renders as an empty
		// box and looks like the builder lost it.
		if (config.previewRevealJs) scripts.push(config.previewRevealJs);

		scripts.push('(' + legacyPreviewText.toString() + ')(window);');

		if (window.gtPbCanvasBridge && window.gtPbCanvasLayout) {
			scripts.push(window.gtPbCanvasLayout.script());
			scripts.push(window.gtPbCanvasBridge.script(config.icons, state.visualMode));
		}
		return { html: docHtml, scripts: scripts };
	}

	// What the frame is showing, per section: everything that shapes its
	// markup (sig), plus its HTML and CSS. Comparing this with state tells a
	// CSS edit or a one-section HTML edit from a change that needs a reload.
	var renderedRecord = null;

	function sectionRecord(section) {
		var structure = Object.assign({}, section);
		delete structure.css;
		delete structure.content;
		return { sig: JSON.stringify(structure), content: section.content || '', css: section.css || '' };
	}

	function previewRecord() {
		var record = { order: [], sections: {}, live: {} };
		state.sections.forEach(function(section) {
			record.order.push(section.uid);
			record.sections[section.uid] = sectionRecord(section);
		});
		return record;
	}

	function previewDocument() {
		try {
			var doc = dom.previewFrame && (dom.previewFrame.contentDocument || dom.previewFrame.contentWindow.document);
			return doc && doc.body && doc.head ? doc : null;
		} catch (error) {
			return null;
		}
	}

	/** True while someone is typing into text on the canvas. */
	function previewEditing() {
		var doc = previewDocument();
		try {
			var active = doc && doc.activeElement;
			return !!(active && active.isContentEditable && doc.hasFocus());
		} catch (error) {
			return false;
		}
	}

	function canvasSnapshot() {
		return state.sections.map(function(section) { return { uid: section.uid, source: section.kind === 'foreign' ? section.serialized : section.content }; });
	}

	/** The frame was changed in place; tell the canvas tools it is current. */
	function markPreviewCurrent() {
		if (!renderedRecord) return;
		state.sections.forEach(function(section) {
			var record = renderedRecord.sections[section.uid];
			if (record && record.sig === sectionRecord(section).sig) record.content = section.content || '';
		});
		if (canvasEditor) canvasEditor.sync(canvasSnapshot());
	}

	// "selector|property|!important" for every declaration. Nested at-rules
	// are flattened; that only makes the check below more cautious.
	function cssDeclarationKeys(css) {
		var keys = {}, rule = /([^{}]+)\{([^{}]*)\}/g, match;
		var source = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
		while ((match = rule.exec(source))) {
			var selector = match[1].replace(/\s+/g, ' ').trim();
			match[2].split(';').forEach(function(declaration) {
				var colon = declaration.indexOf(':');
				if (colon < 1) return;
				keys[selector + '|' + declaration.slice(0, colon).trim().toLowerCase() + '|' + (/!\s*important\s*$/i.test(declaration) ? '!' : '')] = true;
			});
		}
		return keys;
	}

	function cssOnlyAdds(before, after) {
		var next = cssDeclarationKeys(after);
		return Object.keys(cssDeclarationKeys(before)).every(function(key) { return next[key]; });
	}

	function isPlainCodeSection(section) {
		return section.kind !== 'foreign' && !isLinked(section) && !section.format && !section.phpExec && !section.nativeContent &&
			!(section.visualData && Object.keys(section.visualData).length) && !section.collapsed && !section.sectionHidden;
	}

	/**
	 * Swap one code section's HTML in the open frame.
	 *
	 * Only for HTML the browser would build the same way on a reload: no
	 * scripts, PHP or shortcodes, and every top-level node an element the
	 * section owns. Anything else returns null and the frame reloads.
	 */
	function planHtmlSwap(doc, section, before) {
		var after = section.content || '';
		var conversion = window.gtPbCanvasConversion;
		if (!isPlainCodeSection(section) || String(section.js || '').trim()) return null;
		var unsafe = /<\?|<script\b|<template\b|\[\/?[a-zA-Z][\w-]*(?:\s[^\]]*)?\s*\/?\]/i;
		if (unsafe.test(after) || unsafe.test(before)) return null;
		if (config.previewRevealJs && /\breveal\b/.test(after)) return null;
		if (!conversion || !conversion.assertIndependentHtml) return null;
		try { conversion.assertIndependentHtml(after); conversion.assertIndependentHtml(before); } catch (error) { return null; }
		function parse(html) {
			var template = doc.createElement('template');
			template.innerHTML = html;
			var loose = Array.prototype.some.call(template.content.childNodes, function(node) { return node.nodeType === 3 && node.textContent.trim(); });
			return loose ? null : template;
		}
		var previous = parse(before), next = parse(after);
		var roots = Array.prototype.filter.call(doc.querySelectorAll('[data-pb-section="' + section.uid + '"]'), function(node) {
			return !node.parentElement || !node.parentElement.closest('[data-pb-section="' + section.uid + '"]');
		});
		if (!previous || !next || !roots.length || roots.length !== previous.content.children.length || !next.content.children.length) return null;
		return function() {
			var elements = Array.prototype.slice.call(next.content.children);
			roots[0].parentNode.insertBefore(next.content, roots[0]);
			roots.forEach(function(node) { node.remove(); });
			elements.forEach(function(node, index) {
				node.setAttribute('data-pb-section', section.uid);
				node.setAttribute('data-pb-root-index', String(index));
			});
		};
	}

	/**
	 * Update the open frame without reloading it.
	 *
	 * Handles CSS edits and HTML edits to plain code sections. Returns false
	 * whenever a reload is the only way to show the change faithfully.
	 */
	function tryLivePatch() {
		var doc = previewDocument();
		var record = renderedRecord;
		if (!doc || !record || record.order.length !== state.sections.length) return false;

		var cssChanged = [], contentChanged = [];
		for (var i = 0; i < state.sections.length; i++) {
			var section = state.sections[i];
			var before = record.sections[section.uid];
			if (record.order[i] !== section.uid || !before) return false;
			var now = sectionRecord(section);
			if (now.sig !== before.sig) return false;
			if (now.content !== before.content) contentChanged.push(section);
			if (now.css !== before.css) cssChanged.push(section);
		}
		if (!cssChanged.length && !contentChanged.length) return true;

		try {
			var swaps = [];
			for (var c = 0; c < contentChanged.length; c++) {
				var swap = planHtmlSwap(doc, contentChanged[c], record.sections[contentChanged[c].uid].content);
				if (!swap) return false;
				swaps.push(swap);
			}

			var applyCss = null;
			if (cssChanged.length) {
				var exact = doc.getElementById('md-pb-section-css');
				if (exact && !needsServerPreview()) {
					// The content-only frame built this stylesheet from the
					// sections, so it can be rebuilt exactly.
					applyCss = function() {
						exact.textContent = state.sections.filter(function(item) { return item.css && !item.collapsed && !item.sectionHidden; })
							.map(function(item) { return item.css; }).join('\n');
					};
				} else {
					// The server minified this page's section CSS into one
					// sheet. An edit that only adds or changes declarations can
					// be layered after it; removing one needs the server again.
					var ok = cssChanged.every(function(item) {
						return item.kind !== 'foreign' && !isLinked(item) && (item.collapsed || item.sectionHidden || cssOnlyAdds(record.sections[item.uid].css, item.css || ''));
					});
					if (!ok) return false;
					applyCss = function() {
						cssChanged.forEach(function(item) { record.live[item.uid] = item.collapsed || item.sectionHidden ? '' : item.css || ''; });
						var live = doc.getElementById('md-pb-live-css');
						if (!live) {
							live = doc.createElement('style');
							live.id = 'md-pb-live-css';
							var anchor = doc.getElementById('gt-page-block-css') || doc.getElementById('md-pb-section-css');
							if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(live, anchor.nextSibling);
							else doc.body.appendChild(live);
						}
						live.textContent = record.order.filter(function(uid) { return record.live[uid]; }).map(function(uid) {
							return escapeClosingTag(record.live[uid], 'style');
						}).join('\n');
					};
				}
			}

			swaps.forEach(function(run) { run(); });
			if (applyCss) applyCss();
		} catch (error) {
			return false;
		}

		cssChanged.concat(contentChanged).forEach(function(item) { record.sections[item.uid] = sectionRecord(item); });
		if (canvasEditor) canvasEditor.sync(canvasSnapshot());
		if (builderVisual && contentChanged.length) builderVisual.refresh();
		return true;
	}

	/** The section at the top of the canvas and how far into it you are. */
	function capturePreviewAnchor() {
		var doc = previewDocument();
		if (!doc) return null;
		try {
			var win = doc.defaultView;
			var anchor = { x: win.scrollX, y: win.scrollY, uid: '', offset: 0 };
			var roots = doc.querySelectorAll('[data-pb-section]');
			for (var i = 0; i < roots.length; i++) {
				var box = roots[i].getBoundingClientRect();
				if (box.bottom > 0 && box.height) { anchor.uid = roots[i].getAttribute('data-pb-section'); anchor.offset = box.top; break; }
			}
			return anchor;
		} catch (error) {
			return null;
		}
	}

	function restorePreviewAnchor(anchor) {
		var doc = previewDocument();
		if (!doc || !anchor) return;
		try {
			var win = doc.defaultView;
			var node = anchor.uid ? doc.querySelector('[data-pb-section="' + anchor.uid + '"]') : null;
			if (node) win.scrollTo(anchor.x, Math.max(0, win.scrollY + node.getBoundingClientRect().top - anchor.offset));
			else win.scrollTo(anchor.x, anchor.y);
		} catch (error) {}
	}

	function fullPreviewRender() {
		if (!dom.previewFrame) return;

		var snapshot = canvasSnapshot();
		var requestId = state.previewRequestId + 1;
		state.previewRequestId = requestId;
		var record = previewRecord();

		function applyPreview(preview, fallback, layout) {
			if (!dom.previewFrame || requestId !== state.previewRequestId) return;
			var theme = layout === 'theme';
			var interactive = layout === 'interactive';
			// Keep the reader where they were, by section rather than by
			// pixel: the theme and content layouts put the same section at
			// different heights.
			var captured = capturePreviewAnchor();
			var anchor = captured && captured.uid ? captured : (state.previewAnchor || captured);
			renderedRecord = null;
			// One listener per document: a fast second render must not run
			// the previous document's scripts in the new frame.
			dom.previewFrame.onload = function() {
				if (requestId !== state.previewRequestId) return;
				if (interactive) {
					if (canvasEditor) canvasEditor.invalidate();
					return;
				}
				try {
					var doc = dom.previewFrame.contentDocument;
					if (!doc || doc.URL !== 'about:srcdoc') return;
					previewDom.markSections(doc);
					renderedRecord = record;
					if (theme) mountThemeCanvas(dom.previewFrame.contentWindow);
					if (builderVisual) builderVisual.attach(dom.previewFrame.contentWindow);
					(preview.scripts || []).forEach(function(code) {
						var script = doc.createElement('script');
						script.textContent = code;
						doc.body.appendChild(script);
					});
					if (canvasEditor) { if (fallback) canvasEditor.invalidate(); else canvasEditor.sync(snapshot); }
					restorePreviewAnchor(anchor);
					dom.previewFrame.contentWindow.addEventListener('scroll', function() { state.previewAnchor = null; }, { passive: true });
					updateGridOverlay();
				} catch (error) {}
			};
			if (anchor) state.previewAnchor = anchor;
			dom.previewFrame.setAttribute('sandbox', theme ? 'allow-same-origin' : interactive ? 'allow-scripts' : 'allow-scripts allow-same-origin');
			dom.previewFrame.srcdoc = preview.html;
		}

		var sections = getApplyPayloadSections().map(function(section, index) {
			section.collapsed = !!state.sections[index].collapsed;
			return section;
		});
		if (state.previewLayout !== 'content' && config.themePreviewUrl) {
			var layout = state.previewLayout;
			requestThemeDocument(sections).then(function(html) {
				if (requestId !== state.previewRequestId) return;
				applyPreview({ html: html }, false, layout);
				if (dom.previewStatus) dom.previewStatus.hidden = true;
				if (dom.previewLabel) dom.previewLabel.textContent = layout === 'theme' ? 'Theme layout' : 'Theme interactions';
			}).catch(function() {
				if (requestId !== state.previewRequestId) return;
				if (dom.previewStatus) dom.previewStatus.hidden = false;
				if (dom.previewLabel) dom.previewLabel.textContent = 'Theme preview unavailable';
			});
			return;
		}

		if (!needsServerPreview()) {
			applyPreview(buildPreviewDoc());
			if (dom.previewStatus) dom.previewStatus.hidden = true;
			if (dom.previewLabel) dom.previewLabel.textContent = 'Content preview';
			return;
		}

		requestServerPreview(sections)
			.then(function(renderedData) {
				if (requestId !== state.previewRequestId || !dom.previewFrame) return;
				applyPreview(buildPreviewDoc(renderedData));
				if (dom.previewStatus) dom.previewStatus.hidden = true;
				if (dom.previewLabel) dom.previewLabel.textContent = 'Content preview';
			})
			.catch(function() {
				if (requestId !== state.previewRequestId || !dom.previewFrame) return;
				if (dom.previewStatus) dom.previewStatus.hidden = false;
				if (dom.previewLabel) dom.previewLabel.textContent = 'Preview unavailable';
				applyPreview(buildPreviewDoc(),true);
			});
	}

	// Track whether iframe has been initialized with a full render
	var previewInitialized = false;
	var previewForce = false;

	function queuePreviewRender(delay, forceFullRender) {
		if (state.previewTimer) {
			window.clearTimeout(state.previewTimer);
		}

		// A pending reload stays a reload even if a lighter change follows it.
		previewForce = previewForce || !!forceFullRender || !previewInitialized;
		var wait = typeof delay === 'number' ? delay : 0;
		if (previewForce && needsServerPreview()) wait = Math.max(wait, 250);

		state.previewTimer = window.setTimeout(function run() {
			state.previewTimer = null;
			// CSS edits and plain HTML edits keep the document, its scroll
			// position and the canvas selection.
			if (!previewForce && tryLivePatch()) {
				return;
			}

			// Never pull the document out from under someone typing on it;
			// render as soon as they finish.
			if (previewEditing()) {
				state.previewTimer = window.setTimeout(run, 300);
				return;
			}

			previewForce = false;
			fullPreviewRender();
			previewInitialized = true;
		}, wait);
	}

	function getPreviewViewportWidth(mode) {
		switch (mode) {
			case '992':
				return 992;
			case '768':
				return 768;
			case '480':
				return 480;
			case '360':
				return 360;
			default:
				return 0;
		}
	}

	function applyPreviewViewport() {
		if (!dom.previewFrame) {
			return;
		}

		var width = getPreviewViewportWidth(state.previewViewport);
		// A narrower frame reflows the page; keep the same section in view.
		var anchor = capturePreviewAnchor();
		if (anchor && anchor.uid) window.requestAnimationFrame(function() { restorePreviewAnchor(anchor); });
		if (width > 0) {
			dom.previewFrame.style.width = width + 'px';
			dom.previewFrame.style.maxWidth = 'calc(100% - 24px)';
		} else {
			dom.previewFrame.style.width = '';
			dom.previewFrame.style.maxWidth = '';
		}

		if (Array.isArray(dom.viewportButtons)) {
			dom.viewportButtons.forEach(function(button) {
				var viewport = button.getAttribute('data-viewport') || 'desktop';
				var isActive = viewport === state.previewViewport;
				button.classList.toggle('is-active', isActive);
				button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
			});
		}
		if (canvasEditor && canvasEditor.updateResponsive) canvasEditor.updateResponsive();
		updateGridOverlay();
	}


	// -------------------------------------------------------------------------
	// Layout grid
	// -------------------------------------------------------------------------

	// Drawn over the frame rather than inside it, so it works in every preview
	// layout and never becomes part of the page.
	var gridOverlay = null, gridObserver = null;

	function previewContentWidth(frameWidth) {
		var doc = previewDocument();
		var width = 0;
		if (doc) {
			try {
				var size = doc.defaultView.getComputedStyle(doc.body).getPropertyValue('--wp--style--global--content-size').trim();
				if (/^\d+(\.\d+)?px$/.test(size)) width = parseFloat(size);
				else if (/^\d+(\.\d+)?rem$/.test(size)) width = parseFloat(size) * parseFloat(doc.defaultView.getComputedStyle(doc.documentElement).fontSize || 16);
			} catch (error) {}
		}
		if (!width) width = frameWidth - 48;
		return Math.max(120, Math.min(width, frameWidth - 32));
	}

	function updateGridOverlay() {
		if (!gridOverlay || gridOverlay.hidden || !dom.previewFrame || !dom.canvasWrap) return;
		var wrap = dom.canvasWrap.getBoundingClientRect(), frame = dom.previewFrame.getBoundingClientRect();
		if (!frame.width || !frame.height) return;
		var content = previewContentWidth(frame.width);
		var columns = content < 600 ? 4 : content < 900 ? 8 : 12;
		gridOverlay.style.left = (frame.left - wrap.left + (frame.width - content) / 2) + 'px';
		gridOverlay.style.top = (frame.top - wrap.top) + 'px';
		gridOverlay.style.width = content + 'px';
		gridOverlay.style.height = frame.height + 'px';
		gridOverlay.style.setProperty('--pb-grid-columns', String(columns));
		gridOverlay.setAttribute('data-label', Math.round(content) + 'px content · ' + columns + ' columns');
	}

	function setGridOverlay(on) {
		if (!dom.canvasWrap) return;
		if (!gridOverlay) {
			gridOverlay = document.createElement('div');
			gridOverlay.className = 'md-pb-grid-overlay';
			gridOverlay.setAttribute('aria-hidden', 'true');
			gridOverlay.hidden = true;
			dom.canvasWrap.appendChild(gridOverlay);
			if (window.ResizeObserver && dom.previewFrame) {
				gridObserver = new window.ResizeObserver(updateGridOverlay);
				gridObserver.observe(dom.previewFrame);
				gridObserver.observe(dom.canvasWrap);
			}
			window.addEventListener('resize', updateGridOverlay);
		}
		gridOverlay.hidden = !on;
		dom.canvasWrap.classList.toggle('has-grid-overlay', !!on);
		updateGridOverlay();
	}

	// -------------------------------------------------------------------------
	// Section Meta
	// -------------------------------------------------------------------------

	function extractSectionMeta(section, index) {
		var fallbackId = 'section-' + (index + 1);
		var classes = [];

		if (!section || typeof section.content !== 'string' || !section.content.trim()) {
			return { id: fallbackId, classes: classes };
		}

		try {
			var parser = new window.DOMParser();
			var doc = parser.parseFromString(section.content, 'text/html');
			var root = readRootTag(section.content);
			var idNode = doc.querySelector('[id]');
			var classNode = doc.querySelector('[class]');
			var sectionId = root && root.id
				? root.id
				: (idNode && idNode.id ? idNode.id : fallbackId);

			if (classNode && classNode.classList && classNode.classList.length) {
				classes = Array.prototype.slice.call(classNode.classList).slice(0, 8);
			}

			return { id: sectionId, classes: classes };
		} catch (error) {
			return { id: fallbackId, classes: classes };
		}
	}

	function updateStatusBar() {
		if (!dom.statusCount) {
			return;
		}

		var total = state.sections.length;
		var visible = state.sections.filter(function(section) {
			return !section.collapsed && !section.sectionHidden;
		}).length;
		dom.statusCount.textContent = visible + '/' + total + ' sections';
	}

	function renderActiveSectionMeta() {
		if (!dom.activeSectionId || !dom.activeSectionClasses) {
			return;
		}

		var section = getCurrentSection();
		if (isForeign(section) && !useNavigator) {
			dom.activeSectionId.value = section.label || section.blockName || 'WordPress block';
			dom.activeSectionClasses.textContent = 'Edit this content in Visual mode.';
			return;
		}
		if (useNavigator && (isForeign(section) || isLinked(section))) {
			var nativeRoot = isForeign(section) ? readRootTag(section.serialized) : null;
			dom.activeSectionId.value = nativeRoot && nativeRoot.id || '';
			dom.activeSectionClasses.textContent = isLinked(section) ? 'Managed by the library source.' : extractSectionMeta({content: section.serialized}, state.selectedIndex).classes.join(' ');
			return;
		}
		var meta = extractSectionMeta(section, state.selectedIndex);
		dom.activeSectionId.value = useNavigator ? ((readRootTag(section && section.content) || {}).id || '') : meta.id;
		dom.activeSectionClasses.innerHTML = '';

		if (!meta.classes.length) {
			var emptyTag = document.createElement('span');
			emptyTag.className = 'md-pb-meta-class is-empty';
			emptyTag.textContent = 'No classes';
			dom.activeSectionClasses.appendChild(emptyTag);
			return;
		}

		meta.classes.forEach(function(className) {
			var tag = document.createElement('span');
			tag.className = 'md-pb-meta-class';
			tag.textContent = className;
			dom.activeSectionClasses.appendChild(tag);
		});
	}


	// -------------------------------------------------------------------------
	// Panel Controls
	// -------------------------------------------------------------------------

	function setRightPaneMode(mode) {
		var validModes = ['css', 'js'];
		state.rightPaneMode = validModes.indexOf(mode) !== -1 ? mode : 'css';

		if (dom.shell) {
			dom.shell.classList.remove('is-pane-js');
			if (state.rightPaneMode === 'js') {
				dom.shell.classList.add('is-pane-js');
			}
		}

		if (dom.rightPaneLabel) {
			var labels = { css: 'CSS', js: 'JS' };
			dom.rightPaneLabel.textContent = labels[state.rightPaneMode] || 'CSS';
		}

		if (dom.swapRightPaneButton) {
			var nextMode = getNextRightPaneMode();
			var swapLabels = { css: 'CSS', js: 'JS' };
			dom.swapRightPaneButton.textContent = swapLabels[nextMode] || 'JS';
		}

		refreshCodeEditors();
	}

	function getNextRightPaneMode() {
		var modes = ['css', 'js'];
		var idx = modes.indexOf(state.rightPaneMode);
		return modes[(idx + 1) % modes.length];
	}

	function updatePanelVisibility() {
		if (!dom.shell) {
			return;
		}

		var foreign = isForeign(getCurrentSection());
		dom.shell.classList.toggle('is-visual-mode', state.visualMode);
		if (!useNavigator && dom.addSectionButton) dom.addSectionButton.textContent = state.visualMode ? '+ Add code section' : '+ Add Section';
		if (dom.openVisualButton) { dom.openVisualButton.classList.toggle('is-active', state.visualMode); dom.openVisualButton.setAttribute('aria-pressed', state.visualMode ? 'true' : 'false'); }
		dom.shell.classList.toggle('is-code-hidden', !state.showCode || foreign);
		dom.shell.classList.toggle('is-preview-hidden', !state.showPreview);
		dom.shell.classList.toggle('is-sidebar-hidden', !state.showSidebar);

		if (dom.togglePreviewButton) {
			dom.togglePreviewButton.classList.toggle('is-active', state.showPreview);
			dom.togglePreviewButton.setAttribute('aria-pressed', state.showPreview ? 'true' : 'false');
		}

		if (dom.toggleCodeButton) {
			dom.toggleCodeButton.classList.toggle('is-active', state.showCode && !foreign);
			dom.toggleCodeButton.setAttribute('aria-pressed', state.showCode && !foreign ? 'true' : 'false');
			dom.toggleCodeButton.disabled = false;
		}

		if (dom.toggleSectionsButton) {
			dom.toggleSectionsButton.classList.toggle('is-active', state.showSidebar);
			dom.toggleSectionsButton.setAttribute('aria-pressed', state.showSidebar ? 'true' : 'false');
		}

		refreshCodeEditors();
	}


	// -------------------------------------------------------------------------
	// Save
	// -------------------------------------------------------------------------

	function setApplyButtonBusy(isBusy, label) {
		state.applyBusy = !!isBusy;
		if (!dom.applyButton) {
			return;
		}

		dom.applyButton.disabled = !!isBusy;
		if (typeof label === 'string' && label) {
			dom.applyButton.textContent = label;
		}
	}

	function resetApplyButtonLabel() {
		if (!dom.applyButton) {
			return;
		}
		dom.applyButton.textContent = 'Save';
	}

	function extractAjaxErrorMessage(payload, fallback) {
		if (payload && typeof payload === 'object') {
			if (payload.data && typeof payload.data.message === 'string' && payload.data.message) {
				return payload.data.message;
			}
			if (typeof payload.message === 'string' && payload.message) {
				return payload.message;
			}
		}
		return fallback;
	}

	function saveSections(sections) {
		if (draftMissingBaseline) {
			if (dom.saveStatus) { dom.saveStatus.textContent = DRAFT_RECOVERY_HELP; dom.saveStatus.setAttribute('data-error','true'); }
			saveAutosaveDraft();
			return Promise.resolve(false);
		}
		if (!config.saveEndpoint || !config.postId || !config.saveNonce) {
			window.alert('Save endpoint is missing.');
			return Promise.resolve(false);
		}

		if (state.applyBusy) {
			return Promise.resolve(false);
		}

		setApplyButtonBusy(true, 'Saving...');
		if (dom.saveStatus) { dom.saveStatus.textContent = 'Saving…'; dom.saveStatus.removeAttribute('data-error'); }
		var submittedSections = JSON.stringify(sections);
		var submittedTitle = state.pageTitle;
		var submittedSlug = state.pageSlug;
		var submittedTemplate = state.pageTemplate;
		var submittedRemoved = state.removedForeign;

		var form = new window.URLSearchParams();
		form.set('action', config.saveAction || 'md_pb_builder_save');
		form.set('post_id', String(config.postId || 0));
		form.set('pb_nonce', String(config.saveNonce || ''));
		form.set('sections', JSON.stringify(Array.isArray(sections) ? sections : []));
		form.set('page_template', state.pageTemplate || '');
		form.set('post_title', state.pageTitle || '');
		form.set('post_slug', state.pageSlug || '');
		form.set('removed_foreign', String(state.removedForeign || 0));
		form.set('content_hash', config.contentHash || '');
		if (config.metadataHash) form.set('metadata_hash', config.metadataHash);

		return window.fetch(config.saveEndpoint, {
			method: 'POST',
			credentials: 'same-origin',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
			},
			body: form.toString()
		})
			.then(function(response) {
				return response.json().catch(function() {
					throw new Error('Invalid response from save endpoint.');
				});
			})
			.then(function(payload) {
				if (!payload || !payload.success) {
					throw new Error(extractAjaxErrorMessage(payload, 'Could not save Page Blocks.'));
				}

				var hasNewEdits = submittedSections !== JSON.stringify(getApplyPayloadSections()) ||
					submittedTitle !== state.pageTitle || submittedSlug !== state.pageSlug || submittedTemplate !== state.pageTemplate;
				if (!hasNewEdits && payload.data && Array.isArray(payload.data.sections)) {
					hydrateSections(payload.data.sections, true);
				}

				if (payload.data && payload.data.editPostUrl) {
					config.editPostUrl = payload.data.editPostUrl;
				}

				// WordPress sanitises and de-duplicates the slug, so the
				// builder adopts the saved values rather than keeping what it
				// asked for.
				if (state.pageSlug === submittedSlug && payload.data && typeof payload.data.postSlug === 'string') {
					state.pageSlug = payload.data.postSlug;
				}
				if (state.pageTitle === submittedTitle && payload.data && typeof payload.data.postTitle === 'string') {
					state.pageTitle = payload.data.postTitle;
				}
				if (payload.data && payload.data.viewPostUrl) {
					config.viewPostUrl = payload.data.viewPostUrl;
				}

				if (payload.data && payload.data.contentHash) config.contentHash = payload.data.contentHash;
				if (payload.data && payload.data.metadataHash) config.metadataHash = payload.data.metadataHash;
				savedDocument = documentFingerprint(payload.data && Array.isArray(payload.data.sections) ? payload.data.sections : sections,
					payload.data && typeof payload.data.postTitle === 'string' ? payload.data.postTitle : submittedTitle,
					payload.data && typeof payload.data.postSlug === 'string' ? payload.data.postSlug : submittedSlug, submittedTemplate);
				draftConflict = false;
				draftNoticeDismissed = false;
				serverBaseline = { contentHash: config.contentHash, metadataHash: config.metadataHash };
				renderDraftNotice();

				// Those blocks are gone from the page now, so they are no
				// longer a discrepancy the next save has to explain.
				state.removedForeign = Math.max(0, state.removedForeign - submittedRemoved);

				if (hasNewEdits) {
					queueAutosave();
					if (dom.saveStatus) dom.saveStatus.textContent = 'Saved. Newer edits are still unsaved.';
				} else {
					documentDirty = false;
					savedDocument = currentDocumentFingerprint();
					clearAutosaveDraft();
					if (dom.saveStatus) dom.saveStatus.textContent = 'All changes saved';
				}
				setApplyButtonBusy(false, hasNewEdits ? 'Save' : 'Saved');
				window.setTimeout(function() {
					resetApplyButtonLabel();
				}, 1200);
				return !hasNewEdits;
			})
			.catch(function(error) {
				setApplyButtonBusy(false);
				resetApplyButtonLabel();
				if (dom.saveStatus) { dom.saveStatus.textContent = (error && error.message ? error.message : 'Could not save Page Blocks.') + ' Your draft is kept. Use Save to retry.'; dom.saveStatus.setAttribute('data-error','true'); }
				return false;
			});
	}

	function getApplyPayloadSections(sections) {
		return (sections || state.sections).map(function(section) {
			var normalized = normalizeSection(section);

			// A block the builder does not own travels as its original markup
			// and nothing else. Sending it through the page-block fields would
			// hand the server an empty page block and overwrite the real one.
			if (normalized.kind === 'foreign') {
				return {
					kind: 'foreign',
					uid: normalized.uid,
					blockName: normalized.blockName,
					label: normalized.label,
					serialized: normalized.serialized
				};
			}

			return {
				kind: 'block',
				uid: normalized.uid,
				name: normalized.name,
				blockId: normalized.blockId,
				blockSlug: normalized.blockSlug,
				respectConditions: normalized.respectConditions,
				sectionHidden: normalized.sectionHidden || undefined,
				localCopy: normalized.localCopy || undefined,
				nativeContent: normalized.nativeContent || undefined,
				content: normalized.content,
				css: normalized.css,
				js: normalized.js,
				jsLocation: normalized.jsLocation,
				output: normalized.output,
				cssOutput: normalized.cssOutput,
				cssDefer: normalized.cssDefer,
				format: normalized.format,
				phpExec: normalized.phpExec,
				visualData: normalized.visualData || undefined
			};
		});
	}

	function activateApply() {
		// A section edited and saved without the editor ever settling or
		// losing focus would otherwise reach the database with no id.
		if (ensureAllSectionRootIds()) {
			renderAll();
		}

		return saveSections(getApplyPayloadSections());
	}

	/**
	 * Preview what is in the builder, not what was last saved.
	 *
	 * The theme preview endpoint renders posted sections through the page's
	 * template for this request only. Posting to it from a form opens that
	 * document in a new tab, scripts and all. Without the endpoint, the
	 * button says it opens the saved page.
	 */
	function openUnsavedPreview() {
		if (!config.themePreviewUrl) {
			if (config.viewPostUrl) window.open(config.viewPostUrl, '_blank', 'noopener');
			return;
		}
		var form = document.createElement('form');
		form.method = 'post';
		form.action = config.themePreviewUrl;
		form.target = '_blank';
		form.hidden = true;
		var sections = getApplyPayloadSections().map(function(section, index) {
			section.collapsed = !!state.sections[index].collapsed;
			return section;
		});
		[['post_id', String(config.postId || 0)], ['pb_nonce', String(config.previewNonce || '')], ['sections', JSON.stringify(sections)],
			['template', state.pageTemplate || ''], ['title', state.pageTitle || '']].forEach(function(field) {
			var input = document.createElement('input');
			input.type = 'hidden';
			input.name = field[0];
			input.value = field[1];
			form.appendChild(input);
		});
		document.body.appendChild(form);
		form.submit();
		form.remove();
	}

	function activateCancel() {
		if (config.viewPostUrl) {
			window.location.href = config.viewPostUrl;
			return;
		}

		if (config.editPostUrl) {
			window.location.href = config.editPostUrl;
			return;
		}

		window.history.back();
	}


	// -------------------------------------------------------------------------
	// Section CRUD
	// -------------------------------------------------------------------------

	function updateCurrentSectionField(field, value) {
		var section = getCurrentSection();
		if (!section) {
			return;
		}
		if (section[field] === value) {
			return;
		}

		// One undo step per burst of typing, so document Undo and Redo see
		// code edits too. A new burst also clears Redo, which used to stay
		// lit and could replay old changes over the new ones.
		checkpoint('field:' + section.uid + ':' + field);
		section[field] = value;

		if (field === 'content') {
			renderIndexList();
		}

		queuePreviewRender(field === 'css' ? 1000 : 0);
		queueAutosave();
	}

	/**
	 * An edit from the canvas or the element panels.
	 *
	 * `checkpoint` marks the first change of a burst: only that one becomes an
	 * undo step. CSS-only patches and plain HTML edits update the open frame in
	 * place (tryLivePatch); anything else reloads it once the burst settles.
	 */
	function applySectionPatch(uid, patch, checkpoint, reloadContent) {
		var index = indexOfUid(uid);
		if (index < 0 || !patch) return;
		if (checkpoint) pushHistory();
		Object.assign(state.sections[index], patch);
		if (index === state.selectedIndex) {
			state.syncingEditors = true;
			['content', 'css'].forEach(function(key) {
				if (typeof patch[key] !== 'string') return;
				var editorKey = key === 'content' ? 'html' : 'css';
				var textarea = dom[editorKey === 'html' ? 'textareaHtml' : 'textareaCss'];
				if (state.editors[editorKey]) setEditorValue(state.editors[editorKey], patch[key]);
				else if (textarea) textarea.value = patch[key];
			});
			state.syncingEditors = false;
		}
		renderIndexList();
		var keys = Object.keys(patch);
		if (keys.length === 1 && keys[0] === 'css') queuePreviewRender(120);
		else if (keys.every(function(key) { return key === 'content' || key === 'css'; })) queuePreviewRender(300, !!reloadContent);
		else queuePreviewRender(0, true);
		queueAutosave();
		updateHistoryButtons();
	}

	// Document-level undo.
	//
	// CodeMirror gives each pane its own undo for typing, but everything
	// structural - add, delete, duplicate, reorder, import-replace - was
	// one-way. Deleting a section by mistake meant rebuilding it by hand.
	//
	// Snapshots rather than inverse operations: the section list is small,
	// JSON-cloning it is cheap, and a snapshot cannot get out of step with the
	// operation it is meant to reverse. Selection is remembered by uid, so an
	// undo that changes the ordering still lands you on the section you were
	// working on.
	var history = { undo: [], redo: [], limitBytes: 4 * 1024 * 1024 };

	function snapshotDocument() {
		return {
			sections: JSON.parse(JSON.stringify(state.sections)),
			selectedUid: (state.sections[state.selectedIndex] || {}).uid || '',
			removedForeign: state.removedForeign,
			visualMode: state.visualMode,
			showCode: state.showCode,
			showPreview: state.showPreview
		};
	}

	function historyBytes(stack) {
		var total = 0;
		for (var i = 0; i < stack.length; i++) {
			total += JSON.stringify(stack[i].sections).length;
		}
		return total;
	}

	/**
	 * Record the document before a structural change.
	 *
	 * Field edits do not call this: CodeMirror already owns those, and pushing
	 * a whole-document snapshot per keystroke would blow the budget.
	 */
	// A burst is a run of edits to one thing (one code field, one inline text
	// edit) with less than BURST_IDLE ms between them. Its first edit takes the
	// snapshot; the rest join it.
	var BURST_IDLE = 800;
	var burst = { key: '', timer: null };

	function endBurst() {
		if (burst.timer) window.clearTimeout(burst.timer);
		burst.key = '';
		burst.timer = null;
	}

	function checkpoint(key) {
		if (burst.key !== key) pushHistory();
		burst.key = key;
		if (burst.timer) window.clearTimeout(burst.timer);
		burst.timer = window.setTimeout(endBurst, BURST_IDLE);
	}

	function pushHistory() {
		endBurst();
		history.undo.push(snapshotDocument());
		history.redo.length = 0;

		while (history.undo.length > 1 && historyBytes(history.undo) > history.limitBytes) {
			history.undo.shift();
		}
		updateHistoryButtons();
	}

	function restoreSnapshot(snap) {
		if (canvasEditor) canvasEditor.clearSelection();
		state.sections = snap.sections.map(normalizeSection);
		state.removedForeign = snap.removedForeign || 0;
		if (useNavigator) {
			state.visualMode = snap.visualMode;
			state.showCode = snap.showCode;
			state.showPreview = snap.showPreview;
		}
		var idx = indexOfUid(snap.selectedUid);
		state.selectedIndex = idx >= 0 ? idx : Math.min(state.selectedIndex, state.sections.length - 1);
		if (state.selectedIndex < 0) state.selectedIndex = 0;
		renderAll();
		if (builderVisual) builderVisual.refresh();
		queueAutosave();
	}

	function undoDocument() {
		if (!history.undo.length) return false;
		endBurst();
		history.redo.push(snapshotDocument());
		restoreSnapshot(history.undo.pop());
		updateHistoryButtons();
		return true;
	}

	function redoDocument() {
		if (!history.redo.length) return false;
		endBurst();
		history.undo.push(snapshotDocument());
		restoreSnapshot(history.redo.pop());
		updateHistoryButtons();
		return true;
	}

	function updateHistoryButtons() {
		if (dom.undoButton) dom.undoButton.disabled = !history.undo.length;
		if (dom.redoButton) dom.redoButton.disabled = !history.redo.length;
		if (canvasEditor) canvasEditor.updateHistory();
	}

	function addSection(afterIndex) {
		pushHistory();
		var insertAt = typeof afterIndex === 'number' ? afterIndex + 1 : state.sections.length;
		state.sections.splice(insertAt, 0, createDefaultSection());
		state.selectedIndex = insertAt;
		state.visualMode = false;
		state.showCode = true;
		state.showPreview = true;
		renderAll();
		queueAutosave();
	}

	var workspaceClipboard = '';
	function actionNotice(text) { if(canvasEditor)canvasEditor.notify(text,true);else window.alert(text); }
	function clipboardWrite(payload) {
		var codec=window.gtPbCanvasClipboard;if(!codec)return Promise.reject(new Error('Clipboard tools are unavailable. Reload the editor.'));
		workspaceClipboard=codec.encode(payload);
		if(!navigator.clipboard || !navigator.clipboard.writeText)return Promise.resolve(false);
		return navigator.clipboard.writeText(workspaceClipboard).then(function(){return true;},function(){return false;});
	}
	function clipboardRead(text) {
		var codec=window.gtPbCanvasClipboard;
		function read(value){var data=codec && codec.decode(value);if(!data)throw new Error('Copy an element or section from Page Blocks first.');return data;}
		if(typeof text==='string')return Promise.resolve().then(function(){return read(text);});
		if(navigator.clipboard && navigator.clipboard.readText)return navigator.clipboard.readText().then(read,function(){return read(workspaceClipboard);});
		return Promise.resolve().then(function(){return read(workspaceClipboard);});
	}
	function copySection(cut,uid) {
		var index=uid?indexOfUid(uid):state.selectedIndex,section=state.sections[index];if(!section)return Promise.resolve(false);
		var snapshot=JSON.stringify(section),value=normalizeSection(section);delete value.rendered;
		return clipboardWrite({kind:'section',section:value}).then(function(system){
			if(cut){var now=indexOfUid(section.uid);if(!system){actionNotice('Copied within this editor. Allow clipboard access before cutting, so your section stays recoverable.');return false;}if(now<0 || JSON.stringify(state.sections[now])!==snapshot){actionNotice('Section copied. It changed before Cut finished, so it was kept.');return false;}deleteSection(now,true);}
			actionNotice(cut ? 'Cut ' + getSectionDisplayName(section, index) + '. Paste to move it.' : 'Copied ' + getSectionDisplayName(section, index) + (system ? '.' : ' within this editor.'));return true;
		}).catch(function(error){actionNotice(error.message);return false;});
	}
	function pasteSection(payload) {
		if(!payload || payload.kind!=='section')return false;
		var next=normalizeSection(payload.section);next.uid=mintUid();
		if(isForeign(next) || next.nativeContent){
			if(config.canEditNativeBlocks===false)throw new Error('Use the WordPress editor to paste native blocks with your permissions.');
			var api=window.wp && window.wp.blocks,valid=function(bs){return bs.every(function(b){return b.isValid!==false && valid(b.innerBlocks||[]);});};
			if(!api || !window.gtPbCanvasEditor)throw new Error('Native block tools are unavailable.');
			var blocks=api.parse(next.nativeContent?next.content:next.serialized);if(!blocks.length || !valid(blocks))throw new Error('This section could not be pasted safely.');var pastedMarkup=api.serialize(blocks.map(function(b){return window.gtPbCanvasEditor.cloneNative(b,api);}));if(next.nativeContent)next.content=pastedMarkup;else next.serialized=pastedMarkup;next.rendered='';
		}
		pushHistory();state.sections.splice(state.selectedIndex+1,0,next);state.selectedIndex++;state.visualMode=isForeign(next);state.showCode=!state.visualMode;state.showPreview=true;renderAll();queueAutosave();return next.uid;
	}
	function pasteWorkspace(text) {
		return clipboardRead(text).then(function(payload){if(payload.kind==='section'){pasteSection(payload);actionNotice('Section pasted.');}else if(canvasEditor)canvasEditor.pasteClipboard(payload);}).catch(function(error){actionNotice(error.message);});
	}
	function convertSelectedSection(uid) {
		var index = typeof uid === 'string' ? indexOfUid(uid) : state.selectedIndex;
		var source=state.sections[index],convert=window.gtPbCanvasConversion,api=window.wp && window.wp.blocks;if(!source || !convert || !api)return;
		try {
			var next;
			if(isForeign(source)){next=normalizeSection(Object.assign({},convert.visualToCode(api,source.serialized,document),{uid:source.uid,name:getSectionDisplayName(source,index)}));}
			else { if(config.canEditNativeBlocks===false)throw new Error('Use the WordPress editor to edit native blocks with your permissions.');var serialized=convert.codeToVisual(api,source,document),blocks=api.parse(serialized);next=normalizeSection({uid:source.uid,kind:'foreign',blockName:blocks[0].name,label:source.name||'Visual section',serialized:serialized}); }
			pushHistory();if(isForeign(source))state.removedForeign++;state.selectedIndex=index;state.sections[index]=next;state.visualMode=isForeign(next);state.showCode=!state.visualMode;state.showPreview=true;if(canvasEditor)canvasEditor.clearSelection();renderAll();queueAutosave();actionNotice(isForeign(next)?'Converted to Visual. Original code that needs it stays in code blocks. Undo restores the section.':'Converted to Code. Keep the WordPress block comments to convert back with the same layout.');
		}catch(error){actionNotice(error.message);}
	}
	function renderSectionActions() {
		if(!dom.sectionTools)return;var s=getCurrentSection(),convert=dom.sectionTools.querySelector('[data-role="convert-section"]');convert.textContent=isForeign(s)?'Convert to Code':'Convert to Visual';convert.disabled=!s || isLinked(s) || !!s.phpExec || !!s.visualData || config.canEditNativeBlocks===false;
		dom.sectionTools.querySelector('[data-role="cut-section"]').disabled=!s;dom.sectionTools.querySelector('[data-role="copy-section"]').disabled=!s;
	}

	function duplicateSection(index) {
		if (index < 0 || index >= state.sections.length) {
			return;
		}
		var copy = normalizeSection(state.sections[index]);
		if((isForeign(copy) || copy.nativeContent) && window.wp && window.wp.blocks && window.gtPbCanvasEditor) {
			try { var blocks=window.wp.blocks.parse(copy.nativeContent?copy.content:copy.serialized),valid=function(bs) { return bs.every(function(b) { return b.isValid!==false && valid(b.innerBlocks || []); }); };if(!valid(blocks))throw new Error('Invalid block');var duplicateMarkup=window.wp.blocks.serialize(blocks.map(function(b) { return window.gtPbCanvasEditor.cloneNative(b,window.wp.blocks); }));if(copy.nativeContent)copy.content=duplicateMarkup;else copy.serialized=duplicateMarkup; }
			catch(error) { if(canvasEditor)canvasEditor.notify('This section cannot be duplicated safely here. Use the WordPress editor.',true);return; }
		}
		pushHistory();
		copy.uid = mintUid();
		if (copy.content && !copy.nativeContent) {
			copy.content = copy.content.replace(/id=(["'])([^"']+)\1/i, function(match, quote, idValue) {
				// A one-shot '-copy' suffix meant duplicating twice produced two
				// elements sharing an id. Scan what is already on the page and
				// take the next free suffix instead.
				var base = idValue.replace(/-copy(-\d+)?$/, '');
				var used = {};
				state.sections.forEach(function(other) {
					var m = /id=(["'])([^"']+)\1/i.exec(other.content || '');
					if (m) used[m[2]] = true;
				});
				var candidate = base + '-copy';
				var n = 2;
				while (used[candidate]) {
					candidate = base + '-copy-' + n;
					n++;
				}
				return 'id=' + quote + candidate + quote;
			});
		}
		state.sections.splice(index + 1, 0, copy);
		state.selectedIndex = index + 1;
		renderAll();
		queueAutosave();
	}

	function deleteSection(index, clipboardCut, undoNotice) {
		if (index < 0 || index >= state.sections.length) {
			return false;
		}

		var section = state.sections[index];

		// Cut already has a recoverable clipboard copy, and the keyboard
		// command offers Undo in a notice; Delete keeps its confirmation.
		if ((isForeign(section) || useNavigator) && !clipboardCut && !undoNotice) {
			if (!window.confirm(
				(isLinked(section) ? 'Remove ' : 'Delete ') + getSectionDisplayName(section, index) + ' from this page?\n\n' +
				'You can undo this in the current workspace.'
			)) {
				return false;
			}
		}

		pushHistory();
		if (isForeign(section)) state.removedForeign += 1;
		state.sections.splice(index, 1);
		if (useNavigator) state.selectedIndex = index;

		if (!state.sections.length) {
			state.sections.push(normalizeSection({ placeholder: true }));
		}

		if (state.selectedIndex >= state.sections.length) {
			state.selectedIndex = state.sections.length - 1;
		}

		renderAll();
		queueAutosave();
		return true;
	}

	/** A short notice with Undo, for actions that skip their confirmation. */
	var undoNoticeTimer = null;
	function showUndoNotice(text) {
		if (!dom.shell) return;
		var notice = dom.shell.querySelector('.md-pb-snackbar');
		if (!notice) {
			notice = document.createElement('div');
			notice.className = 'md-pb-snackbar';
			notice.setAttribute('role', 'status');
			notice.innerHTML = '<span></span><button type="button" class="md-pb-button" data-role="snackbar-undo">Undo</button>' +
				'<button type="button" class="md-pb-icon-btn" data-role="snackbar-close" aria-label="Dismiss" title="Dismiss">' + icon('x') + '</button>';
			notice.querySelector('[data-role="snackbar-undo"]').addEventListener('click', function() { undoDocument(); notice.hidden = true; });
			notice.querySelector('[data-role="snackbar-close"]').addEventListener('click', function() { notice.hidden = true; });
			dom.shell.appendChild(notice);
		}
		notice.querySelector('span').textContent = text;
		notice.hidden = false;
		if (undoNoticeTimer) window.clearTimeout(undoNoticeTimer);
		undoNoticeTimer = window.setTimeout(function() { notice.hidden = true; }, 8000);
	}

	function toggleCollapse(index) {
		var section = state.sections[index];
		if (!section) return;
		if (section.sectionHidden) {
			pushHistory();
			Object.assign(section, visibilityPatch(section));
			renderAll();
			queueAutosave();
		} else {
			section.collapsed = !section.collapsed;
			renderAll();
		}
	}

	function reorderSections(fromIndex, toIndex, selectMoved) {
		if (navigatorPanel && navigatorPanel.filtered()) return;
		if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) {
			return;
		}

		if (fromIndex >= state.sections.length || toIndex >= state.sections.length) {
			return;
		}

		pushHistory();
		var moved = state.sections.splice(fromIndex, 1)[0];
		state.sections.splice(toIndex, 0, moved);

		if (selectMoved || state.selectedIndex === fromIndex) {
			state.selectedIndex = toIndex;
		} else if (fromIndex < state.selectedIndex && toIndex >= state.selectedIndex) {
			state.selectedIndex -= 1;
		} else if (fromIndex > state.selectedIndex && toIndex <= state.selectedIndex) {
			state.selectedIndex += 1;
		}

		renderAll();
		queueAutosave();
		if (navigatorPanel) navigatorPanel.announce('Moved ' + getSectionDisplayName(moved, toIndex) + ' to position ' + (toIndex + 1) + ' of ' + state.sections.length + '.');
	}

	function selectSection(index) {
		if (index < 0 || index >= state.sections.length) {
			return;
		}
		selectSectionFromPreview(index);
		if (canvasEditor && state.visualMode) canvasEditor.selectSectionRoot(state.sections[index].uid);
		var section = state.sections[index];
		if (!useNavigator || (!section.sectionHidden && (isForeign(section) || isLinked(section) || section.content.trim()))) {
			scrollPreviewToSection(index);
		}
	}

	/**
	 * Select a section because the preview was clicked.
	 *
	 * Deliberately not selectSection(): that re-renders the preview and
	 * scrolls it, which would throw away the inline edit the same click is
	 * about to open. The panel and the code editors follow; the iframe is
	 * already showing the right thing and is left untouched.
	 */
	function selectSectionFromPreview(index, fromCanvas) {
		if ('number' !== typeof index || index < 0 || index >= state.sections.length) {
			return;
		}

		var section = state.sections[index];
		var visual = (useNavigator && fromCanvas && state.visualMode) || isForeign(section) || !!section.visualData;
		var modeChanged = state.visualMode !== visual || state.showCode === visual;
		state.visualMode = visual;
		state.showCode = !visual;
		state.showPreview = true;
		if (useNavigator && !visual && !section.content.trim()) {
			if (section.css && !section.js) setRightPaneMode('css');
			if (section.js && !section.css) setRightPaneMode('js');
		}
		if (state.selectedIndex === index && !modeChanged) {
			return;
		}

		state.selectedIndex = index;
		renderIndexList();
		renderCurrentSectionToEditors();
		refreshCodeEditors();
		ensureSelectedIndexVisible();
		if (canvasEditor) canvasEditor.sync();
	}

	function scrollPreviewToSection(index) {
		if (!dom.previewFrame || !dom.previewFrame.contentWindow) {
			return;
		}

		try {
			var iframeDoc = dom.previewFrame.contentDocument || dom.previewFrame.contentWindow.document;
			if (!iframeDoc || !iframeDoc.body) {
				return;
			}

			var target = state.sections[index];
			var marker = target ? iframeDoc.querySelector('[data-pb-section="' + target.uid + '"]') : null;
			if (marker) {
				marker.scrollIntoView({ behavior: useNavigator ? 'instant' : 'smooth', block: useNavigator ? 'nearest' : 'start' });
			}
		} catch (error) {
			// cross-origin or iframe not ready
		}
	}


	// -------------------------------------------------------------------------
	// Rendering
	// -------------------------------------------------------------------------

	function isEmptyOutline() {
		var only = state.sections[0];
		return state.sections.length === 1 && only && only.placeholder && !isForeign(only) && !isLinked(only) &&
			!only.phpExec && !only.format && !only.visualData && !only.nativeContent && !only.name &&
			!only.sectionHidden && [only.content, only.css, only.js].every(function(value) { return !value.trim(); });
	}

	function insertOutlineSection(input, afterUid) {
		var index = afterUid ? indexOfUid(afterUid) : state.selectedIndex;
		if (afterUid && index < 0) {
			if (navigatorPanel) navigatorPanel.announce('Choose a new insertion destination. The original section is no longer on the page.');
			return '';
		}
		var empty = isEmptyOutline();
		var section = normalizeSection(input);
		pushHistory();
		state.selectedIndex = empty ? 0 : index + 1;
		state.sections.splice(state.selectedIndex, empty ? 1 : 0, section);
		state.visualMode = isForeign(section);
		state.showCode = !state.visualMode;
		state.showPreview = true;
		renderAll();
		queueAutosave();
		if (navigatorPanel) {
			navigatorPanel.announce('Inserted ' + getSectionDisplayName(section, state.selectedIndex) + '.');
			navigatorPanel.focusSelection();
		}
		return section.uid;
	}

	function openSectionPicker(event) {
		if (!useNavigator || !canvasEditor || !canvasEditor.openPicker) {
			addSection(state.selectedIndex);
			return;
		}
		state.showPreview = true;
		state.showSidebar = true;
		updatePanelVisibility();
		canvasEditor.openPicker(event && event.currentTarget || dom.addSectionButton);
	}

	function canEditOutlineNative(section) {
		return config.canEditNativeBlocks !== false && config.canEditNativeBlocks !== '' &&
			/^core\/(group|columns|column|heading|paragraph|buttons|button|image|video|audio|file)$/.test(section.blockName) &&
			/^\s*<!--\s+wp:/.test(section.serialized);
	}

	// Replace just the opening block comment. The authored markup, inner
	// blocks, classes, and anchors stay byte for byte as they were.
	function updateNativeOutlineMetadata(section, changes) {
		var opener = /^(\s*<!--\s+wp:[\w/-]+)(?:\s+(\{(?:(?!-->)[\s\S])*?\}))?(\s+\/?-->)/.exec(section.serialized);
		if (!opener) throw new Error('The block metadata could not be read.');
		var attrs = opener[2] ? JSON.parse(opener[2]) : {};
		var metadata = Object.assign({}, attrs.metadata, changes);
		Object.keys(metadata).forEach(function(key) { if (metadata[key] === undefined) delete metadata[key]; });
		if (Object.keys(metadata).length) attrs.metadata = metadata;
		else delete attrs.metadata;
		var encoded = JSON.stringify(attrs).replace(/\\\\/g, '\\u005c').replace(/--/g, '\\u002d\\u002d')
			.replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\\"/g, '\\u0022');
		return opener[1] + (Object.keys(attrs).length ? ' ' + encoded : '') + opener[3] + section.serialized.slice(opener[0].length);
	}

	function renameOutlineSection(uid, title) {
		var section = state.sections[indexOfUid(uid)];
		if (!section) return;
		var native = isForeign(section), serialized;
		if (native) {
			if (!canEditOutlineNative(section)) return;
			try { serialized = updateNativeOutlineMetadata(section, { name: title }); }
			catch (error) { navigatorPanel.announce('Could not rename this block. ' + error.message); return; }
		}
		pushHistory();
		if (native) {
			section.serialized = serialized;
			section.authorLabel = title;
			section.label = title;
		} else {
			section.name = title;
		}
		renderIndexList();
		navigatorPanel.announce('Renamed section to ' + title + '.');
		queueAutosave();
	}

	function visibilityPatch(section) {
		var hidden = !section.sectionHidden;
		if (!isForeign(section)) return { sectionHidden: hidden, collapsed: false };
		return {
			sectionHidden: hidden,
			serialized: updateNativeOutlineMetadata(section, { gtPbbHidden: hidden || undefined })
		};
	}

	function canHideOutlineSection(section) {
		if (section.sectionHidden) return true;
		if (isForeign(section)) return canEditOutlineNative(section);
		if (isLinked(section) || section.phpExec || section.visualData) return false;
		var conversion = window.gtPbCanvasConversion;
		try {
			if (!conversion || !conversion.assertIndependentHtml || /<\?|\[\/?[a-zA-Z][\w-]*(?:\s[^\]]*)?\s*\/?\]/.test(section.content)) return false;
			conversion.assertIndependentHtml(section.content);
			return true;
		} catch (error) { return false; }
	}

	function outlineActions(uid, summary) {
		var index = indexOfUid(uid);
		var section = state.sections[index];
		if (!section) return [];
		var native = isForeign(section), linked = isLinked(section), canEdit = !native || canEditOutlineNative(section);
		var actions = [];
		function add(label, run) {
			actions.push({ label: label, run: function() { var at = indexOfUid(uid); if (at >= 0) run(at); } });
		}
		if (canEdit) {
			actions.push({ label: 'Rename section', rename: true });
			add('Duplicate section', function(at) {
				duplicateSection(at);
				navigatorPanel.announce('Duplicated ' + summary.title + '.');
			});
		}
		if (!navigatorPanel.filtered()) {
			if (index > 0) add('Move up', function(at) { reorderSections(at, at - 1, true); });
			if (index < state.sections.length - 1) add('Move down', function(at) { reorderSections(at, at + 1, true); });
		}
		add('Copy section', function() { copySection(false, uid); });
		add('Cut section', function() { copySection(true, uid); });
		if (canHideOutlineSection(section)) add(section.sectionHidden ? 'Show on page' : 'Hide from page', function(at) {
			try {
				var patch = visibilityPatch(state.sections[at]);
				pushHistory();
				Object.assign(state.sections[at], patch);
				renderAll();
				queueAutosave();
				navigatorPanel.announce((patch.sectionHidden ? 'Hidden ' : 'Showing ') + summary.title + '. Undo is available.');
			} catch (error) { navigatorPanel.announce(error.message); }
		});
		if (canEdit && !linked && !section.sectionHidden && !section.phpExec && !section.visualData &&
			config.canEditNativeBlocks !== false && config.canEditNativeBlocks !== '') {
			add(native ? 'Convert to Code…' : 'Convert to Visual…', function() {
				if (!window.confirm('Convert ' + summary.title + ' to ' + (native ? 'Code' : 'Visual') +
					'? The section markup may change. You can undo conversion before leaving this workspace.')) return;
				convertSelectedSection(uid);
			});
		}
		actions.push({ separator: true });
		actions.push({ label: linked ? 'Remove from this page' : 'Delete section', danger: true, run: function() {
			deleteSection(indexOfUid(uid));
		} });
		return actions;
	}

	function setupSectionsNavigator() {
		dom.shell.classList.add('has-sections-navigator');
		var codeOptions = dom.bottom.querySelector('.md-pb-options');
		var settings = document.createElement('details');
		settings.className = 'md-pb-section-settings';
		var summary = document.createElement('summary');
		summary.className = 'md-pb-chrome-icon';
		summary.innerHTML = icon('settings');
		summary.setAttribute('aria-label', 'Section settings');
		summary.title = 'Section settings';
		codeOptions.before(settings);
		settings.append(summary, codeOptions);
		var meta = dom.shell.querySelector('.md-pb-meta');
		meta.querySelector('.md-pb-meta-title').textContent = 'HTML ID';
		dom.activeSectionId.setAttribute('aria-label', 'HTML ID');
		var cssClasses = document.createElement('div');
		cssClasses.className = 'md-pb-meta-title';
		cssClasses.textContent = 'CSS classes';
		dom.activeSectionClasses.before(cssClasses);
		navigatorPanel = window.gtPbSectionsNavigator.mount({
			list: dom.indexList, count: dom.sectionCount, tools: dom.sectionTools,
			inspector: dom.canvasInspector, meta: meta, addButton: dom.addSectionButton,
			userId: config.userId, icon: icon, isEmpty: isEmptyOutline, add: openSectionPicker,
			sections: function() { return state.sections; },
			activeUid: function() { return (getCurrentSection() || {}).uid; },
			select: function(uid) { selectSection(indexOfUid(uid)); },
			rename: renameOutlineSection, actions: outlineActions
		});
	}

	function setupCompactToolbar() {
		var topbar = dom.shell.querySelector('.md-pb-topbar');
		var actions = topbar.querySelector('.md-pb-topbar-actions');
		var right = topbar.querySelector('.md-pb-topbar-right');
		var toolbar = dom.canvasWrap.querySelector('.md-pb-canvas-toolbar');
		var brand = topbar.querySelector('.md-pb-brand');
		brand.innerHTML = icon('stack-2');
		brand.title = 'Page Blocks';

		var utilityGroup = document.createElement('div');
		utilityGroup.className = 'md-pb-topbar-utilities';
		utilityGroup.id = 'md-pb-topbar-utilities';
		[
			[dom.toggleSectionsButton, 'layout-sidebar', 'Sections'],
			[dom.openVisualButton, 'layout', 'Visual'],
			[dom.toggleCodeButton, 'code', 'Code'],
			[dom.togglePreviewButton, 'eye', 'Canvas'],
			[dom.libraryButton, 'books', 'Library'],
			[dom.previewFrontendButton, 'external-link', config.themePreviewUrl ? 'Preview with unsaved changes' : 'View saved page'],
			[dom.cancelButton, 'x', 'Close']
		].forEach(function(control) {
			if (!control[0]) return;
			control[0].classList.add('md-pb-chrome-icon');
			control[0].innerHTML = icon(control[1]);
			control[0].title = control[2];
			control[0].setAttribute('aria-label', control[2]);
		});
		[
			[dom.toggleAiButton, 'sparkles', 'AI Assistant'],
			[dom.performanceButton, 'gauge', 'Performance'],
			[dom.pageSettingsButton, 'settings', 'Page settings'],
			[dom.shortcutsButton, 'keyboard', 'Keyboard shortcuts']
		].forEach(function(control) {
			control[0].classList.add('md-pb-chrome-icon');
			control[0].innerHTML = icon(control[1]);
			var caption = document.createElement('span');
			caption.className = 'md-pb-utility-caption';
			caption.textContent = control[2];
			control[0].appendChild(caption);
			control[0].title = control[2];
			control[0].setAttribute('aria-label', control[2]);
			utilityGroup.appendChild(control[0]);
		});

		var more = document.createElement('button');
		more.type = 'button';
		more.className = 'md-pb-chrome-icon md-pb-topbar-more';
		more.innerHTML = icon('dots');
		more.title = 'More tools';
		more.setAttribute('aria-label', more.title);
		more.setAttribute('aria-controls', utilityGroup.id);
		more.setAttribute('aria-expanded', 'false');
		function closeTools(restoreFocus) {
			if (more.getAttribute('aria-expanded') !== 'true') return;
			more.setAttribute('aria-expanded', 'false');
			if (restoreFocus) more.focus();
		}
		more.addEventListener('click', function() {
			var open = more.getAttribute('aria-expanded') === 'true';
			more.setAttribute('aria-expanded', String(!open));
		});
		right.addEventListener('keydown', function(event) {
			if (event.key !== 'Escape' || more.getAttribute('aria-expanded') !== 'true') return;
			event.stopPropagation();
			closeTools(true);
		});
		utilityGroup.addEventListener('click', function() { closeTools(true); }, true);
		document.addEventListener('pointerdown', function(event) {
			if (!right.contains(event.target)) closeTools(false);
		});
		window.addEventListener('resize', function() { closeTools(false); });

		right.append(more, utilityGroup);
		actions.prepend(dom.previewFrontendButton);
		actions.appendChild(dom.cancelButton);
		topbar.querySelector('.md-pb-topbar-left').appendChild(dom.addSectionButton);
		topbar.appendChild(actions);
		topbar.insertBefore(toolbar, right);

		if (dom.previewLayout) {
			var label = document.createElement('label');
			label.className = 'md-pb-chrome-select md-pb-layout-select';
			label.title = 'Preview layout';
			label.innerHTML = icon('world');
			dom.previewLayout.before(label);
			label.appendChild(dom.previewLayout);
			dom.previewLayout.options[0].textContent = 'Theme';
			dom.previewLayout.options[1].textContent = 'Interactive';
			dom.previewLayout.options[2].textContent = 'Content only';
			function updateLayoutIcon() {
				var mode = dom.previewLayout.value;
				label.firstElementChild.dataset.icon = mode === 'interactive' ? 'eye' : mode === 'content' ? 'code' : 'world';
			}
			dom.previewLayout.addEventListener('change', updateLayoutIcon);
			updateLayoutIcon();
		}
	}

	function renderIndexList() {
		renderSectionActions();
		if (!dom.indexList) {
			return;
		}

		if (navigatorPanel) {
			navigatorPanel.render(false);
			updateStatusBar();
			renderActiveSectionMeta();
			return;
		}
		var previousScrollTop = dom.indexList.scrollTop;
		dom.indexList.innerHTML = '';

		state.sections.forEach(function(section, index) {
			var item = document.createElement('li');
			item.className = 'md-pb-index-item';
			item.setAttribute('data-index', String(index));
			item.setAttribute('tabindex', '0');

			if (index === state.selectedIndex) {
				item.classList.add('is-selected');
			}

			if (section.collapsed || section.sectionHidden) {
				item.classList.add('is-collapsed');
			}

			if (isForeign(section)) {
				item.classList.add('is-foreign');
				item.title = section.blockName
					? section.blockName + ' — select content in Visual mode'
					: 'Edit this content in the WordPress editor';
			} else if (isLinked(section)) {
				item.classList.add('is-linked');
			}

			var nameButton = document.createElement('button');
			nameButton.type = 'button';
			nameButton.className = 'md-pb-index-item-name';
			nameButton.textContent = getSectionDisplayName(section, index);
			nameButton.setAttribute('data-action', 'select');
			nameButton.setAttribute('data-index', String(index));
			nameButton.title = 'Click to select, double-click to rename';

			// Double-click to rename
			nameButton.addEventListener('dblclick', function(e) {
				e.stopPropagation();
				if (isForeign(state.sections[index])) {
					return;
				}
				var idx = parseInt(nameButton.getAttribute('data-index') || '', 10);
				if (Number.isNaN(idx) || idx < 0 || idx >= state.sections.length) return;

				var current = state.sections[idx].name || getSectionDisplayName(state.sections[idx], idx);
				var input = document.createElement('input');
				input.type = 'text';
				input.className = 'md-pb-index-rename-input';
				input.value = current;

				function commitRename() {
					var newName = input.value.trim();
					state.sections[idx].name = newName;
					renderIndexList();
					queueAutosave();
				}

				input.addEventListener('blur', commitRename);
				input.addEventListener('keydown', function(ke) {
					if (ke.key === 'Enter') { ke.preventDefault(); input.blur(); }
					if (ke.key === 'Escape') { ke.preventDefault(); input.value = current; input.blur(); }
				});

				nameButton.replaceWith(input);
				input.focus();
				input.select();
			});

			var grip = document.createElement('span');
			grip.className = 'md-pb-index-grip';
			grip.innerHTML = icon('grip-vertical');
			grip.setAttribute('aria-hidden', 'true');

			var actions = document.createElement('div');
			actions.className = 'md-pb-index-item-actions';

			var collapse = document.createElement('button');
			collapse.type = 'button';
			collapse.className = 'md-pb-icon-btn';
			collapse.innerHTML = icon(section.collapsed ? 'eye-off' : 'eye');
			collapse.title = section.sectionHidden ? 'Show on page' : section.collapsed ? 'Show section' : 'Hide section';
			collapse.setAttribute('data-action', 'collapse');
			collapse.setAttribute('data-index', String(index));

			var duplicate = document.createElement('button');
			duplicate.type = 'button';
			duplicate.className = 'md-pb-icon-btn';
			duplicate.innerHTML = icon('copy');
			duplicate.title = 'Duplicate section';
			duplicate.setAttribute('data-action', 'duplicate');
			duplicate.setAttribute('data-index', String(index));

			var remove = document.createElement('button');
			remove.type = 'button';
			remove.className = 'md-pb-icon-btn';
			remove.innerHTML = icon('trash');
			remove.title = 'Delete section';
			remove.setAttribute('data-action', 'delete');
			remove.setAttribute('data-index', String(index));

			if (isForeign(section)) {
				var badge = document.createElement('span');
				badge.className = 'md-pb-index-badge';
				// Short label: the panel is ~200px and a sentence here left the
				// section name about 36px to render in. The full explanation
				// lives in the tooltip and in the note above the code panes.
				var nativeEditable = config.canEditNativeBlocks !== false && /^core\/(group|columns|column|heading|paragraph|buttons|button|image|video|audio|file)$/.test(section.blockName);
				badge.textContent = nativeEditable ? 'Block' : 'Locked';
				badge.title = nativeEditable ? 'Edit directly in Visual mode.' : (section.label || section.blockName || 'This block') +
					' is not a Page Block — edit it in the WordPress editor.';
				actions.appendChild(badge);
				// Locked means the builder will not rewrite its markup, not
				// that it has to stay on the page. Removing it is a decision
				// about the page, which is what this panel is for.
				remove.title = 'Delete this block from the page';
				if (section.sectionHidden) actions.appendChild(collapse);
				actions.appendChild(remove);
			} else {
				if (isLinked(section)) {
					var linkBadge = document.createElement('span');
					linkBadge.className = 'md-pb-index-badge is-link';
					linkBadge.textContent = '#' + section.blockId;
					linkBadge.title = 'Renders Page Blocks library block #' + section.blockId;
					actions.appendChild(linkBadge);
				}
				actions.appendChild(collapse);
				actions.appendChild(duplicate);
				actions.appendChild(remove);
			}
			item.appendChild(grip);
			item.appendChild(nameButton);
			item.appendChild(actions);
			dom.indexList.appendChild(item);
		});

		if (dom.sectionCount) {
			dom.sectionCount.textContent = String(state.sections.length);
		}

		dom.indexList.scrollTop = previousScrollTop;
		updateStatusBar();
		renderActiveSectionMeta();
	}

	/**
	 * Set a CodeMirror's contents and reset its undo stack.
	 *
	 * clearHistory appeared nowhere in this file while setValue was called from
	 * three places, so CodeMirror's undo stack survived a section switch and the
	 * first Cmd+Z after switching pasted the previous section's code into the
	 * current one - an undo that silently corrupted the thing it was undoing.
	 */
	function setEditorValue(editor, value) {
		if (!editor || !editor.codemirror) return false;
		editor.codemirror.setValue(value || '');
		if (typeof editor.codemirror.clearHistory === 'function') {
			editor.codemirror.clearHistory();
		}
		return true;
	}

	function renderCurrentSectionToEditors() {
		var section = getCurrentSection();
		if (!section) {
			return;
		}

		state.syncingEditors = true;
		if (state.hasCodeMirror) {
			if (state.editors.html) {
				setEditorValue(state.editors.html, section.content || '');
			}
			if (state.editors.css) {
				setEditorValue(state.editors.css, section.css || '');
			}
			if (state.editors.js) {
				setEditorValue(state.editors.js, section.js || '');
			}
		} else {
			dom.textareaHtml.value = section.content || '';
			dom.textareaCss.value = section.css || '';
			dom.textareaJs.value = section.js || '';
		}
		state.syncingEditors = false;

		if (useNavigator) {
			var title = dom.bottom.querySelector('.md-pb-bottom-title');
			title.textContent = 'Code · ' + getSectionDisplayName(section, state.selectedIndex);
		}
		dom.jsLocation.value = section.jsLocation;
		dom.format.checked = !!section.format;
		dom.phpExec.checked = !!section.phpExec;
		dom.cssFile.checked = section.cssOutput === 'file' || (!section.cssOutput && section.output === 'file');
		dom.cssDefer.checked = !!section.cssDefer;
		dom.cssDefer.closest('label').hidden = !dom.cssFile.checked;
		applyLinkedSectionLock(section);
		updatePanelVisibility();
		renderDetachControl(section);
		if (canvasEditor) canvasEditor.render();
		renderActiveSectionMeta();
		updateStatusBar();
	}

	/**
	 * A linked section renders a library row, so anything typed into these
	 * fields would be silently discarded at render time. Lock them and say
	 * why, rather than accept edits that go nowhere.
	 */
	function applyLinkedSectionLock(section) {
		var foreign = isForeign(section);
		var linked  = isLinked(section);
		var locked  = foreign || linked || !!section.visualData;
		var reason  = '';

		if (foreign) {
			// Showing the block's own markup here would invite editing it,
			// and the builder has no way to write structured block markup
			// back. It is displayed in the list and preview instead.
			reason = (section.label || section.blockName || 'This block') +
				' is not a Page Block. It stays exactly as it is and keeps its ' +
				'place on the page — edit it in the WordPress editor.';
		} else if (linked) {
			reason = useNavigator ? 'This section follows ' + (section.sourceName || 'a library item') + '. Detach a copy to edit its code here.' : 'This section renders Page Blocks library block #' + section.blockId +
				'. Edit it in the library, or detach a copy to edit it here.';
		}

		if (section.visualData) reason = 'Use the canvas conversion action, or the WordPress editor, to convert this prototype section to native blocks.';

		if (state.hasCodeMirror) {
			['html', 'css', 'js'].forEach(function(key) {
				if (state.editors[key] && state.editors[key].codemirror) {
					state.editors[key].codemirror.setOption('readOnly', locked ? 'nocursor' : false);
				}
			});
		}

		[dom.textareaHtml, dom.textareaCss, dom.textareaJs].forEach(function(node) {
			if (node) {
				node.readOnly = locked;
				node.title = reason;
			}
		});

		[dom.jsLocation, dom.format, dom.phpExec, dom.cssFile, dom.cssDefer].forEach(function(node) {
			if (node) {
				node.disabled = locked;
				node.title = reason;
			}
		});

		if (dom.shell) {
			dom.shell.classList.toggle('is-section-linked', locked);
			// A linked section has code worth reading, greyed out. A foreign
			// one has none the builder can show — three empty read-only
			// editors say nothing the note above them does not.
			dom.shell.classList.toggle('is-section-foreign', foreign);
		}

		// Rendered as a strip above the code panes (CSS attr()), so the lock
		// is visible rather than only discoverable by trying to type.
		if (dom.bottom) {
			if (locked) {
				dom.bottom.setAttribute('data-linked-note', reason);
			} else {
				dom.bottom.removeAttribute('data-linked-note');
			}
		}
	}

	/**
	 * Detach control for a linked section.
	 *
	 * Copies the library row's code into this placement and clears the link,
	 * so the section becomes editable here while the library block itself is
	 * left untouched for everything else that points at it.
	 */
	function renderDetachControl(section) {
		if (!dom.bottom) {
			return;
		}

		var existing = dom.bottom.querySelector('.md-pb-detach-bar');
		if (existing) {
			existing.remove();
		}

		if (!isLinked(section) || !(section.sourceId ?? section.blockId)) {
			return;
		}

		var bar = document.createElement('div');
		bar.className = 'md-pb-detach-bar';

		var text = document.createElement('span');
		text.className = 'md-pb-detach-text';
		text.textContent = useNavigator ? 'Linked to ' + (section.sourceName || 'a library item') + '.' : 'Renders library block #' + section.blockId + '.';

		var button = document.createElement('button');
		button.type = 'button';
		// md-pb-btn and md-pb-btn-secondary are not classes this stylesheet
		// has, so this button was falling through to the browser's — and the
		// theme's — default and looked like nothing else in the builder.
		button.className = 'md-pb-button md-pb-detach-btn';
		button.innerHTML = icon('unlink') + '<span class="md-pb-detach-btn-label">Detach a copy</span>';
		button.title = 'Copy the library code into this section. The library block is not changed.';

		var buttonLabel = button.querySelector('.md-pb-detach-btn-label');

		button.addEventListener('click', function() {
			var current = getCurrentSection();
			if (!isLinked(current)) {
				return;
			}
			if (!window.confirm(
				'Copy library block #' + current.blockId + ' into this section?\n\n' +
				'This section stops following the library. The library block itself is unchanged, ' +
				'and every other page using it keeps updating.'
			)) {
				return;
			}

			var cfg = window.mdPbBuilder || {};
			if (!cfg.restUrl) {
				window.alert('Cannot reach the Page Blocks library from here.');
				return;
			}

			button.disabled = true;
			buttonLabel.textContent = 'Detaching…';

			window.fetch(cfg.restUrl.replace(/\/$/, '') + '/blocks/' + (current.sourceId ?? current.blockId), {
				credentials: 'same-origin',
				headers: { 'X-WP-Nonce': cfg.restNonce || '' }
			}).then(function(res) {
				if (!res.ok) { throw new Error('HTTP ' + res.status); }
				return res.json();
			}).then(function(row) {
				if (!state.sections.includes(current)) return;
				if (useNavigator) pushHistory();
				current.content = typeof row.content === 'string' ? row.content : '';
				current.css = typeof row.css === 'string' ? row.css : '';
				current.js = typeof row.js === 'string' ? row.js : '';
				current.jsLocation = row.js_location === 'inline' ? 'inline' : 'footer';
				current.output = row.output === 'file' ? 'file' : 'inline';
				current.format = !!row.format;
				current.phpExec = !!row.php_exec;
				current.blockId = 0;
				current.blockSlug = '';
				current.localCopy = true;

				renderIndexList();
				renderCurrentSectionToEditors();
				queuePreviewRender(0, true);
				queueAutosave();
			}).catch(function() {
				button.disabled = false;
				buttonLabel.textContent = 'Detach a copy';
				window.alert('Could not load that library block. Nothing was changed.');
			});
		});

		bar.appendChild(text);
		bar.appendChild(button);
		dom.bottom.insertBefore(bar, dom.bottom.firstChild);
	}

	function refreshCodeEditors() {
		if (!state.hasCodeMirror) {
			return;
		}

		window.requestAnimationFrame(function() {
			Object.keys(state.editors).forEach(function(key) {
				if (state.editors[key] && state.editors[key].codemirror) {
					state.editors[key].codemirror.refresh();
				}
			});
		});
	}

	function renderAll() {
		clampSelectedIndex();
		renderIndexList();
		renderCurrentSectionToEditors();
		refreshCodeEditors();
		if (navigatorPanel) navigatorPanel.reveal();
		// tryLivePatch() compares every section with what the frame shows and
		// reloads on any structural difference, so CSS-only and plain HTML
		// differences (an undo of a style edit, say) skip the reload.
		queuePreviewRender(0);
		if (builderVisual) builderVisual.refresh();
	}

	function ensureSelectedIndexVisible() {
		if (!dom.indexList) return;
		if (navigatorPanel) { navigatorPanel.reveal(); return; }
		window.requestAnimationFrame(function() {
			var item = dom.indexList.querySelector('.md-pb-index-item[data-index="' + String(state.selectedIndex) + '"]');
			if (item && typeof item.scrollIntoView === 'function') {
				item.scrollIntoView({ block: 'nearest' });
			}
		});
	}

	function hydrateSections(sections, preserveSelection) {
		var selectedIndex = state.selectedIndex;
		var previous = state.sections;
		state.sections = sanitizeSections(sections);
		if (preserveSelection && previous.length === state.sections.length) {
			state.sections.forEach(function(section, index) {
				section.uid = previous[index].uid;
				section.collapsed = previous[index].collapsed;
			});
		}
		state.selectedIndex = preserveSelection ? Math.min(selectedIndex, state.sections.length - 1) : 0;
		ensureAllSectionRootIds();
		renderAll();
	}


	// -------------------------------------------------------------------------
	// Bottom Panel Resize
	// -------------------------------------------------------------------------

	function setBottomHeight(value, preserve) {
		if (!dom.shell) {
			return;
		}

		var viewportHeight = window.innerHeight || document.documentElement.clientHeight || 900;
		var minBottom = 240;
		var maxBottom = Math.max(minBottom, viewportHeight - 210);
		var clamped = Math.min(maxBottom, Math.max(minBottom, Math.round(value)));

		if (!preserve) state.bottomHeight = clamped;
		dom.shell.style.setProperty('--pb-bottom-height', clamped + 'px');
		refreshCodeEditors();
	}


	// -------------------------------------------------------------------------
	// Cursor Scroll Sync
	// -------------------------------------------------------------------------

	var cursorScrollTimer = null;

	function scrollPreviewToHtmlCursor(cm) {
		if (!dom.previewFrame || !dom.previewFrame.contentWindow) {
			return;
		}

		try {
			var iframeDoc = dom.previewFrame.contentDocument || dom.previewFrame.contentWindow.document;
			if (!iframeDoc || !iframeDoc.body) {
				return;
			}

			var cursor = cm.getCursor();
			var line = cm.getLine(cursor.line);
			if (typeof line !== 'string') {
				return;
			}

			var idMatch = line.match(/id\s*=\s*["']([^"']+)["']/i);
			if (idMatch) {
				var el = iframeDoc.getElementById(idMatch[1]);
				if (el) {
					el.scrollIntoView({ behavior: 'smooth', block: 'center' });
					return;
				}
			}

			var classMatch = line.match(/class\s*=\s*["']([^"']+)["']/i);
			if (classMatch) {
				var firstClass = classMatch[1].trim().split(/\s+/)[0];
				if (firstClass) {
					var elByClass = iframeDoc.querySelector('.' + CSS.escape(firstClass));
					if (elByClass) {
						elByClass.scrollIntoView({ behavior: 'smooth', block: 'center' });
						return;
					}
				}
			}
		} catch (error) {
			// cross-origin or iframe not ready
		}
	}


	// -------------------------------------------------------------------------
	// CSS Class Autocomplete
	// -------------------------------------------------------------------------

	function extractClassesFromHtml() {
		var classMap = {};
		state.sections.forEach(function(section) {
			if (!section.content) {
				return;
			}
			var matches = section.content.match(/class\s*=\s*["']([^"']+)["']/gi);
			if (!matches) {
				return;
			}
			matches.forEach(function(match) {
				var inner = match.match(/class\s*=\s*["']([^"']+)["']/i);
				if (inner && inner[1]) {
					inner[1].trim().split(/\s+/).forEach(function(cls) {
						if (cls.length > 1) {
							classMap[cls] = true;
						}
					});
				}
			});
		});

		// Also include theme CSS classes from config
		if (Array.isArray(config.cssClasses)) {
			config.cssClasses.forEach(function(cls) {
				if (cls && cls.length > 1) {
					classMap[cls] = true;
				}
			});
		}

		return Object.keys(classMap).sort();
	}

	// -------------------------------------------------------------------------
	// Emmet expansion (minimal parser for 90% cases)
	// Supports: tag, .class, #id, [attr="val"], {text}, >, +, *N, $ numbering
	// -------------------------------------------------------------------------

	var EMMET_VOID_TAGS = {
		area:1,base:1,br:1,col:1,embed:1,hr:1,img:1,input:1,
		link:1,meta:1,param:1,source:1,track:1,wbr:1
	};

	function emmetParse(input) {
		var pos = 0;
		var len = input.length;

		function peek() { return pos < len ? input.charAt(pos) : ''; }
		function consume() { return input.charAt(pos++); }
		function match(re) { return re.test(peek()); }

		function parseIdentifier() {
			var s = '';
			while (pos < len && /[\w-]/.test(input.charAt(pos))) s += consume();
			return s;
		}

		function parseElement() {
			var tag = '';
			if (match(/[a-zA-Z]/)) tag = parseIdentifier();
			if (!tag) tag = 'div';

			var node = { tag: tag, classes: [], id: '', attrs: [], text: '', children: [], multiply: 1 };

			while (pos < len) {
				var c = peek();
				if (c === '.') {
					consume();
					var cls = parseIdentifier();
					if (cls) node.classes.push(cls);
				} else if (c === '#') {
					consume();
					node.id = parseIdentifier();
				} else if (c === '[') {
					consume();
					var attrStr = '';
					while (pos < len && peek() !== ']') attrStr += consume();
					if (peek() === ']') consume();
					node.attrs.push(attrStr.trim());
				} else if (c === '{') {
					consume();
					var text = '';
					while (pos < len && peek() !== '}') text += consume();
					if (peek() === '}') consume();
					node.text = text;
				} else if (c === '*') {
					consume();
					var num = '';
					while (pos < len && /\d/.test(peek())) num += consume();
					node.multiply = parseInt(num, 10) || 1;
				} else {
					break;
				}
			}

			return node;
		}

		function parseSequence() {
			var first = parseElement();
			if (peek() === '>') {
				consume();
				first.children.push(parseSequence());
			}
			if (peek() === '+') {
				consume();
				var sibling = parseSequence();
				return { siblings: [first, sibling] };
			}
			return first;
		}

		return parseSequence();
	}

	function emmetRender(node, index) {
		// Flatten sibling wrappers
		if (node.siblings) {
			var parts = [];
			node.siblings.forEach(function(n) {
				parts.push(emmetRender(n, index));
			});
			return parts.join('\n');
		}

		var out = '';
		var count = node.multiply || 1;
		for (var i = 1; i <= count; i++) {
			var currentIdx = i;
			var classes = node.classes.map(function(c) { return c.replace(/\$+/g, currentIdx); });
			var id = node.id.replace(/\$+/g, currentIdx);
			var text = node.text.replace(/\$+/g, currentIdx);

			var attrs = '';
			if (id) attrs += ' id="' + id + '"';
			if (classes.length) attrs += ' class="' + classes.join(' ') + '"';
			node.attrs.forEach(function(a) { attrs += ' ' + a; });

			if (EMMET_VOID_TAGS[node.tag]) {
				out += '<' + node.tag + attrs + '>';
			} else {
				var childrenHtml = '';
				node.children.forEach(function(c) { childrenHtml += emmetRender(c, currentIdx); });

				if (text && !childrenHtml) {
					out += '<' + node.tag + attrs + '>' + text + '</' + node.tag + '>';
				} else if (childrenHtml) {
					out += '<' + node.tag + attrs + '>\n\t' + childrenHtml.split('\n').join('\n\t') + '\n</' + node.tag + '>';
				} else {
					out += '<' + node.tag + attrs + '></' + node.tag + '>';
				}
			}
			if (i < count) out += '\n';
		}
		return out;
	}

	function tryEmmetExpand(cm) {
		var cursor = cm.getCursor();
		var line = cm.getLine(cursor.line);
		if (typeof line !== 'string') return false;

		var uptoCursor = line.slice(0, cursor.ch);

		// Don't expand if cursor is inside a tag or attribute value
		var lastLt = uptoCursor.lastIndexOf('<');
		var lastGt = uptoCursor.lastIndexOf('>');
		if (lastLt > lastGt) return false;

		// Match abbreviation at end: tag chars followed by emmet operators
		// Characters allowed: a-zA-Z0-9 . # > + * [ ] { } = " ' - _ $
		var match = uptoCursor.match(/([a-zA-Z][a-zA-Z0-9]*[\w.#>+*\[\]\{\}="'\-\$]*)$/);
		if (!match) return false;

		var abbr = match[1];

		// Require some emmet operator to trigger (avoid expanding plain words)
		if (!/[.#>+*\[\{]/.test(abbr)) return false;

		var expanded;
		try {
			var tree = emmetParse(abbr);
			expanded = emmetRender(tree, 1);
		} catch (e) {
			return false;
		}

		if (!expanded || expanded.indexOf('<') === -1) return false;

		// Replace abbreviation with expansion
		cm.replaceRange(
			expanded,
			{ line: cursor.line, ch: cursor.ch - abbr.length },
			cursor
		);

		// Place cursor at first empty text slot
		var newPos = findFirstCursorSlot(cm, cursor.line, cursor.ch - abbr.length, expanded);
		if (newPos) cm.setCursor(newPos);

		return true;
	}

	function findFirstCursorSlot(cm, startLine, startCh, expanded) {
		// Find first empty >< pair or empty "" attr
		var lines = expanded.split('\n');
		for (var i = 0; i < lines.length; i++) {
			var ln = lines[i];
			// Empty attribute value: class="" / href=""
			var attrMatch = ln.match(/\w+=""/);
			if (attrMatch) {
				return { line: startLine + i, ch: (i === 0 ? startCh : 0) + attrMatch.index + attrMatch[0].indexOf('"') + 1 };
			}
			// Empty element body: ><
			var bodyMatch = ln.match(/><\//);
			if (bodyMatch) {
				return { line: startLine + i, ch: (i === 0 ? startCh : 0) + bodyMatch.index + 1 };
			}
		}
		return null;
	}

	function getHtmlClassHintData(cm) {
		if (!window.CodeMirror || !window.CodeMirror.Pos) {
			return null;
		}

		var cursor = cm.getCursor();
		var line = cm.getLine(cursor.line);
		if (typeof line !== 'string') {
			return null;
		}

		var uptoCursor = line.slice(0, cursor.ch);

		// Match when cursor is inside class="..." value
		var classMatch = uptoCursor.match(/class\s*=\s*["']([^"']*)$/i);
		if (!classMatch) {
			return null;
		}

		// Extract the partial class name being typed (last word after space)
		var classValue = classMatch[1];
		var fragmentMatch = classValue.match(/(?:^|\s)([^\s]*)$/);
		var fragment = fragmentMatch ? fragmentMatch[1].toLowerCase() : '';
		var start = cursor.ch - (fragmentMatch ? fragmentMatch[1].length : 0);

		var allClasses = extractClassesFromHtml();
		if (!allClasses.length) {
			return null;
		}

		// Prefix match first, then contains match
		var list = allClasses.filter(function(cls) {
			return !fragment || cls.toLowerCase().indexOf(fragment) === 0;
		});

		if (!list.length && fragment) {
			list = allClasses.filter(function(cls) {
				return cls.toLowerCase().indexOf(fragment) !== -1;
			});
		}

		if (!list.length) {
			return null;
		}

		return {
			list: list.slice(0, 200),
			from: window.CodeMirror.Pos(cursor.line, start),
			to: window.CodeMirror.Pos(cursor.line, cursor.ch)
		};
	}

	function triggerHtmlClassHint(cm) {
		if (!cm || typeof cm.showHint !== 'function') {
			return;
		}
		if (cm.state && cm.state.completionActive) {
			return;
		}
		if (!getHtmlClassHintData(cm)) {
			return;
		}

		cm.showHint({
			hint: function(instance) {
				return getHtmlClassHintData(instance);
			},
			completeSingle: false
		});
	}

	function getCssClassHintData(cm) {
		if (!window.CodeMirror || !window.CodeMirror.Pos) {
			return null;
		}

		var cursor = cm.getCursor();
		var line = cm.getLine(cursor.line);
		if (typeof line !== 'string') {
			return null;
		}

		var uptoCursor = line.slice(0, cursor.ch);
		var dotMatch = uptoCursor.match(/\.([a-zA-Z_-][\w-]*)$/);
		if (!dotMatch) {
			return null;
		}

		var fragment = dotMatch[1].toLowerCase();
		var start = cursor.ch - dotMatch[1].length;
		var htmlClasses = extractClassesFromHtml();
		if (!htmlClasses.length) {
			return null;
		}

		var list = htmlClasses.filter(function(cls) {
			return cls.toLowerCase().indexOf(fragment) === 0;
		});

		if (!list.length) {
			list = htmlClasses.filter(function(cls) {
				return cls.toLowerCase().indexOf(fragment) !== -1;
			});
		}

		if (!list.length) {
			return null;
		}

		return {
			list: list.slice(0, 200),
			from: window.CodeMirror.Pos(cursor.line, start),
			to: window.CodeMirror.Pos(cursor.line, cursor.ch)
		};
	}


	// -------------------------------------------------------------------------
	// Code Editors
	// -------------------------------------------------------------------------

	function setupCodeEditors() {
		var hasCodeEditor = !!(window.wp && wp.codeEditor && typeof wp.codeEditor.initialize === 'function');
		state.hasCodeMirror = hasCodeEditor;

		if (!hasCodeEditor) {
			dom.textareaHtml.addEventListener('blur', function() {
				commitRootIdForCurrentSection();
			});
			dom.textareaHtml.addEventListener('input', function(event) {
				updateCurrentSectionField('content', event.target.value);
				queueRootIdCommit();
			});
			dom.textareaCss.addEventListener('input', function(event) {
				updateCurrentSectionField('css', event.target.value);
			});
			dom.textareaJs.addEventListener('input', function(event) {
				updateCurrentSectionField('js', event.target.value);
			});
			dom.textareaHtml.addEventListener('focus', function() {
				state.activeEditorKey = 'html';
			});
			dom.textareaCss.addEventListener('focus', function() {
				state.activeEditorKey = 'css';
			});
			dom.textareaJs.addEventListener('focus', function() {
				state.activeEditorKey = 'js';
			});
			return;
		}

		var map = [
			{ key: 'html', textarea: dom.textareaHtml, field: 'content' },
			{ key: 'css', textarea: dom.textareaCss, field: 'css' },
			{ key: 'js', textarea: dom.textareaJs, field: 'js' }
		];

		map.forEach(function(item) {
			var settings = config.codeEditorSettings && config.codeEditorSettings[item.key] ? config.codeEditorSettings[item.key] : {};
			settings.codemirror = settings.codemirror || {};
			settings.codemirror.screenReaderLabel = item.key.toUpperCase() + ' source';

			// Tab in HTML editor = Emmet expansion
			if (item.key === 'html') {
				var htmlCmSettings = settings.codemirror || {};
				var htmlExtraKeys = htmlCmSettings.extraKeys || {};
				htmlExtraKeys['Tab'] = function(cm) {
					if (cm.somethingSelected()) {
						// If text is selected, indent it (default Tab behavior)
						return window.CodeMirror ? window.CodeMirror.Pass : undefined;
					}
					var expanded = tryEmmetExpand(cm);
					if (expanded) return;
					// Otherwise, default Tab (insert tab/indent)
					return window.CodeMirror ? window.CodeMirror.Pass : undefined;
				};
				htmlCmSettings.extraKeys = htmlExtraKeys;
				settings.codemirror = htmlCmSettings;
			}

			if (item.key === 'css') {
				var cmSettings = settings.codemirror || {};
				var extraKeys = cmSettings.extraKeys || {};
				extraKeys['Ctrl-Space'] = function(cm) {
					var hintData = getCssClassHintData(cm);
					if (hintData && cm.showHint) {
						cm.showHint({
							hint: function() { return getCssClassHintData(cm); },
							completeSingle: false
						});
					}
				};
				extraKeys['Cmd-Space'] = extraKeys['Ctrl-Space'];
				cmSettings.extraKeys = extraKeys;
				settings.codemirror = cmSettings;
			}

			var editor = wp.codeEditor.initialize(item.textarea, settings);
			if (!editor || !editor.codemirror) {
				return;
			}

			state.editors[item.key] = editor;
			editor.codemirror.on('focus', function() {
				state.activeEditorKey = item.key;
			});
			editor.codemirror.on('change', function(instance) {
				if (state.syncingEditors) {
					return;
				}
				updateCurrentSectionField(item.field, instance.getValue());
				if ('content' === item.field) {
					queueRootIdCommit();
				}
			});

			if (item.key === 'html') {
				// Waiting for blur matters: adding an id on every keystroke
				// would fire while the opening tag is still half typed.
				editor.codemirror.on('blur', function() {
					window.clearTimeout(cursorScrollTimer);
					cursorScrollTimer = null;
					commitRootIdForCurrentSection();
				});

				editor.codemirror.on('cursorActivity', function(instance) {
					if (cursorScrollTimer) {
						window.clearTimeout(cursorScrollTimer);
					}
					cursorScrollTimer = null;
					// Inline edits and section selection also move CodeMirror's
					// cursor via setValue. Only an active HTML editor may steer
					// the preview; otherwise typing on the canvas scrolls it away.
					if (state.syncingEditors || !instance.hasFocus()) return;
					cursorScrollTimer = window.setTimeout(function() {
						cursorScrollTimer = null;
						// Focus can move to the canvas during the debounce delay.
						if (state.syncingEditors || !instance.hasFocus()) return;
						scrollPreviewToHtmlCursor(instance);
					}, 400);
				});

			}
		});
	}

	function focusEditor(editorKey) {
		state.activeEditorKey = editorKey;

		if (editorKey === 'css') {
			setRightPaneMode('css');
		}

		if (editorKey === 'js') {
			setRightPaneMode('js');
		}

		if (state.hasCodeMirror && state.editors[editorKey] && state.editors[editorKey].codemirror) {
			state.editors[editorKey].codemirror.focus();
			return;
		}

		if (editorKey === 'html' && dom.textareaHtml) {
			dom.textareaHtml.focus();
			return;
		}

		if (editorKey === 'css' && dom.textareaCss) {
			dom.textareaCss.focus();
			return;
		}

		if (editorKey === 'js' && dom.textareaJs) {
			dom.textareaJs.focus();
		}
	}


	// -------------------------------------------------------------------------
	// AI Chat Sidebar
	// -------------------------------------------------------------------------

	function getActiveTab() {
		var editors = state.editors;
		var keys = ['html', 'css', 'js'];
		for (var i = 0; i < keys.length; i++) {
			var ed = editors[keys[i]];
			if (ed && ed.codemirror && ed.codemirror.hasFocus()) {
				return keys[i];
			}
		}
		if (keys.indexOf(state.activeEditorKey) !== -1) {
			return state.activeEditorKey;
		}
		if (state.rightPaneMode === 'js') {
			return 'js';
		}
		if (state.rightPaneMode === 'css') {
			return 'css';
		}
		return 'html';
	}

	function toggleAiPanel(forceOpen) {
		var shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : !state.aiOpen;
		state.aiOpen = shouldOpen;

		if (dom.shell) {
			dom.shell.classList.toggle('is-ai-open', shouldOpen);
		}

		if (dom.toggleAiButton) {
			dom.toggleAiButton.classList.toggle('is-active', shouldOpen);
			dom.toggleAiButton.setAttribute('aria-pressed', shouldOpen ? 'true' : 'false');
		}

		if (shouldOpen && dom.aiInput) {
			window.setTimeout(function() { dom.aiInput.focus(); }, 100);
		}

		if (!shouldOpen && state.aiBusy && state.aiXhr) {
			state.aiXhr.abort();
			state.aiBusy = false;
			state.aiXhr = null;
		}
	}

	function captureSelectionAndOpenPrompt() {
		state.aiSelection = '';
		state.aiSelectionEditor = null;

		var activeTab = getActiveTab();
		var editorKeys = [activeTab].concat(['html', 'css', 'js'].filter(function(k) { return k !== activeTab; }));

		for (var i = 0; i < editorKeys.length; i++) {
			var key = editorKeys[i];
			var ed = state.editors[key];
			var cm = ed && ed.codemirror ? ed.codemirror : null;
			if (cm && typeof cm.getSelection === 'function') {
				var sel = cm.getSelection();
				if (sel && sel.length > 0) {
					state.aiSelection = sel;
					state.aiSelectionEditor = key;
					break;
				}
			}
		}

		toggleAiPanel(true);

		if (state.aiSelection && dom.aiSelectionBadge) {
			dom.aiSelectionBadge.style.display = '';
			dom.aiSelectionBadge.textContent = state.aiSelectionEditor.toUpperCase() + ' sel';
		} else if (dom.aiSelectionBadge) {
			dom.aiSelectionBadge.style.display = 'none';
		}
	}

	function startNewAiChat() {
		state.aiMessages = [];
		state.aiSelection = '';
		state.aiSelectionEditor = null;
		if (dom.aiSelectionBadge) {
			dom.aiSelectionBadge.style.display = 'none';
		}
		if (dom.aiInput) {
			dom.aiInput.value = '';
		}
		renderAiMessages();
	}

	function addAiMessage(role, content) {
		state.aiMessages.push({ role: role, content: content });
		renderAiMessages();
	}

	/** A failed request is a message to read, not code that was "not applied". */
	function addAiError(text) {
		state.aiMessages.push({ role: 'assistant', content: text, error: true });
		renderAiMessages();
	}

	function renderAiMessages() {
		if (!dom.aiMessages) return;
		dom.aiMessages.innerHTML = '';

		if (!state.aiMessages.length) {
			var empty = document.createElement('div');
			empty.className = 'md-pb-ai-empty';
			empty.innerHTML = '<div class="md-pb-ai-empty-icon">AI</div><p>Ask AI to generate or edit code for the current section.</p><p class="md-pb-ai-hint">Tip: Select code first, then open AI to edit just that selection.</p>';
			dom.aiMessages.appendChild(empty);
			return;
		}

		state.aiMessages.forEach(function(msg) {
			var bubble = document.createElement('div');
			bubble.className = 'md-pb-ai-msg md-pb-ai-msg--' + msg.role;

			if (msg.role === 'user') {
				bubble.textContent = msg.content;
			} else if (msg.error) {
				bubble.className += ' is-error';
				bubble.setAttribute('role', 'alert');
				bubble.textContent = msg.content;
			} else {
				var applied = Array.isArray(msg.applied) ? msg.applied : [];

				var status = document.createElement('div');
				status.className = 'md-pb-ai-status';

				if (applied.length) {
					status.textContent = 'Applied to ' + formatFieldList(applied);
				} else if (msg.undone) {
					status.className += ' is-undone';
					status.textContent = 'Undone — the section is back as it was.';
				} else {
					status.className += ' is-undone';
					status.textContent = 'Not applied. ' + (msg.reason || 'Select a code section and try again.');
				}

				bubble.appendChild(status);

				// The code is the working, not the result. It is here to be
				// checked, so it folds away.
				var details = document.createElement('details');
				details.className = 'md-pb-ai-details';

				var summary = document.createElement('summary');
				summary.textContent = 'Show code';
				details.appendChild(summary);

				var pre = document.createElement('pre');
				pre.className = 'md-pb-ai-code';
				pre.textContent = msg.content;
				details.appendChild(pre);
				bubble.appendChild(details);

				if (msg.undo) {
					var undoBtn = document.createElement('button');
					undoBtn.type = 'button';
					undoBtn.className = 'md-pb-button md-pb-ai-undo-btn';
					undoBtn.textContent = 'Undo';
					undoBtn.title = 'Put the section back the way it was before this reply';
					undoBtn.addEventListener('click', function() {
						if (undoAiCode(msg.undo)) {
							msg.undo = null;
							msg.applied = [];
							msg.undone = true;
							renderAiMessages();
						}
					});
					bubble.appendChild(undoBtn);
				}
			}

			dom.aiMessages.appendChild(bubble);
		});

		// Scroll to bottom
		dom.aiMessages.scrollTop = dom.aiMessages.scrollHeight;
	}

	/**
	 * Put the assistant's code into the section.
	 *
	 * @return {?{index:number,fields:string[],before:Object}} What changed, so
	 *         it can be put back, or null if there was nothing to apply.
	 */
	/**
	 * Apply an AI reply.
	 *
	 * `reqUid` and `reqTab` are captured when the request is sent. Without them
	 * this resolved getCurrentSection() and getActiveTab() *on return* - after
	 * a wait that can run two minutes - so a reply landed on whatever section
	 * and tab happened to be in front when it arrived.
	 */
	function applyAiCode(code, reqUid, reqTab) {
		var idx = typeof reqUid === 'string' && reqUid ? indexOfUid(reqUid) : state.selectedIndex;
		if (idx < 0) {
			// The section was deleted while the request was in flight. Dropping
			// the reply is correct; applying it somewhere else is not.
			return { reason: 'The section this reply was for has been removed.' };
		}

		var section = state.sections[idx];
		if (!section) return { reason: 'The section this reply was for has been removed.' };
		if (isForeign(section)) return { reason: getSectionDisplayName(section, idx) + ' is a visual (block) section. Select a code section, or convert this one to Code first.' };
		if (isLinked(section)) return { reason: getSectionDisplayName(section, idx) + ' follows a library item. Detach a copy to edit its code here.' };

		var tab = reqTab || 'html';
		var fieldMap = { html: 'content', css: 'css', js: 'js' };

		// Extract bundled CSS/JS from HTML
		var extracted = null;
		if (tab === 'html') {
			extracted = extractAiGeneratedAssets(code);
			if (extracted.hasBundle && extracted.html) {
				code = extracted.html;
			} else {
				extracted = null;
			}
		}

		var undo = {
			// uid, not index: a reorder between apply and undo used to make
			// undo restore a different section's content over the wrong one.
			uid: section.uid,
			fields: [],
			before: {
				content: section.content || '',
				css: section.css || '',
				js: section.js || ''
			}
		};

		var changes = {};
		changes[tab] = code;
		if (extracted && extracted.hasCssTag) changes.css = extracted.css;
		if (extracted && extracted.hasJsTag) changes.js = extracted.js;

		// One document undo step for the whole reply, written to the section
		// the request was about rather than whatever is selected now.
		pushHistory();
		Object.keys(changes).forEach(function(key) {
			section[fieldMap[key]] = changes[key];
			undo.fields.push(key);
			if (idx === state.selectedIndex) setSectionFieldFromAi(key, changes[key]);
		});
		if (idx === state.selectedIndex && (tab === 'css' || tab === 'js')) setRightPaneMode(tab);

		renderIndexList();
		queuePreviewRender(0, tab === 'html');
		queueAutosave();

		return undo;
	}

	function undoAiCode(undo) {
		if (!undo) {
			return false;
		}

		var idx = indexOfUid(undo.uid);
		if (idx < 0 || !state.sections[idx]) {
			// The section is gone. Return cleanly rather than restoring its
			// content over whatever now occupies that index.
			return false;
		}

		var section = state.sections[idx];
		pushHistory();
		section.content = undo.before.content;
		section.css = undo.before.css;
		section.js = undo.before.js;

		if (idx === state.selectedIndex) {
			renderCurrentSectionToEditors();
			refreshCodeEditors();
		}

		renderIndexList();
		queuePreviewRender(0, true);
		queueAutosave();

		return true;
	}


	function populateAiModelSelect() {
		if (!dom.aiModelSelect || !Array.isArray(config.aiModels)) {
			return;
		}

		var providerFlags = {
			openai: !!config.aiHasOpenAI,
			anthropic: !!config.aiHasAnthropic,
			gemini: !!config.aiHasGemini
		};

		var groups = {};
		config.aiModels.forEach(function(m) {
			if (!providerFlags[m.provider]) {
				return;
			}
			if (!groups[m.provider]) {
				groups[m.provider] = [];
			}
			groups[m.provider].push(m);
		});

		var providerLabels = { openai: 'OpenAI', anthropic: 'Anthropic', gemini: 'Google' };
		dom.aiModelSelect.textContent = '';
		dom.aiModelSelect.disabled = false;
		dom.aiModelSelect.removeAttribute('title');

		Object.keys(groups).forEach(function(provider) {
			var optgroup = document.createElement('optgroup');
			optgroup.label = providerLabels[provider] || provider;
			groups[provider].forEach(function(m) {
				var opt = document.createElement('option');
				opt.value = m.id;
				opt.textContent = m.label;
				if (m.id === state.aiModel) {
					opt.selected = true;
				}
				optgroup.appendChild(opt);
			});
			dom.aiModelSelect.appendChild(optgroup);
		});

		if (dom.aiModelSelect.options.length === 0) {
			var noOpt = document.createElement('option');
			noOpt.textContent = 'No API keys configured';
			noOpt.disabled = true;
			noOpt.selected = true;
			dom.aiModelSelect.appendChild(noOpt);
			dom.aiModelSelect.disabled = true;
			dom.aiModelSelect.title = 'Add an API key in Page Blocks settings.';
			setAiAvailable(false);
			return;
		}
		setAiAvailable(true);

		// The list only offers providers this site has a key for, so the
		// configured default can be absent. The select would then show its
		// first option while the state still held the missing model, and the
		// request came back "No API key configured for <provider>".
		if (dom.aiModelSelect.selectedIndex < 0 || !dom.aiModelSelect.value) {
			dom.aiModelSelect.selectedIndex = 0;
		}
		state.aiModel = dom.aiModelSelect.value;
	}

	function aiSettingsUrl() {
		if (config.aiSettingsUrl) return config.aiSettingsUrl;
		// admin-ajax.php sits next to admin.php, where the settings page lives.
		var ajax = String(config.saveEndpoint || '');
		return config.canManageLibrary !== false && /admin-ajax\.php$/.test(ajax) ? ajax.replace(/admin-ajax\.php$/, 'admin.php?page=gt_pb_settings') : '';
	}

	/** Without a key, sending can only fail: say how to add one instead. */
	function setAiAvailable(available) {
		state.aiAvailable = available;
		if (dom.aiGenerateButton) {
			dom.aiGenerateButton.disabled = !available || state.aiBusy;
			dom.aiGenerateButton.title = available ? 'Send (Enter)' : 'Add an API key to use the assistant';
		}
		if (dom.aiInput) dom.aiInput.disabled = !available;
		if (!dom.aiPanel) return;
		var notice = dom.aiPanel.querySelector('.md-pb-ai-key-notice');
		if (available) { if (notice) notice.remove(); return; }
		if (notice) return;
		notice = document.createElement('div');
		notice.className = 'md-pb-ai-key-notice';
		notice.setAttribute('role', 'note');
		var url = aiSettingsUrl();
		var text = document.createElement('p');
		text.textContent = url ? 'The assistant needs an OpenAI, Anthropic or Google API key. Add one in Page Blocks settings, then reload the builder.' : 'The assistant needs an API key. Ask a site administrator to add one in Page Blocks settings.';
		notice.appendChild(text);
		if (url) {
			var link = document.createElement('a');
			link.href = url;
			link.target = '_blank';
			link.rel = 'noopener';
			link.className = 'md-pb-button';
			link.textContent = 'Open AI settings';
			notice.appendChild(link);
		}
		var messages = dom.aiPanel.querySelector('[data-role="ai-messages"]');
		dom.aiPanel.insertBefore(notice, messages);
	}

	function hasAiGeneratedId(attributes) {
		if (!attributes || typeof attributes !== 'string') {
			return false;
		}
		return /\bid\s*=\s*(['"])ai-generated\1/i.test(attributes) ||
			/\bid\s*=\s*ai-generated(?:\s|$)/i.test(attributes);
	}

	function extractAiGeneratedAssets(htmlCode) {
		var source = typeof htmlCode === 'string' ? htmlCode : '';
		var result = { html: source, css: '', js: '', hasBundle: false, hasCssTag: false, hasJsTag: false };

		if (!source) return result;

		var html = source.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, function(match, attrs, inner) {
			if (!hasAiGeneratedId(attrs)) return match;
			result.hasBundle = true;
			result.hasCssTag = true;
			var c = (inner || '').trim();
			if (c) result.css = result.css ? (result.css + '\n\n' + c) : c;
			return '';
		});

		html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, function(match, attrs, inner) {
			if (!hasAiGeneratedId(attrs)) return match;
			result.hasBundle = true;
			result.hasJsTag = true;
			var c = (inner || '').trim();
			if (c) result.js = result.js ? (result.js + '\n\n' + c) : c;
			return '';
		});

		result.html = html.replace(/\n{3,}/g, '\n\n').trim();
		return result;
	}

	function setSectionFieldFromAi(editorKey, value) {
		var editor = state.editors[editorKey];
		var cm = editor && editor.codemirror ? editor.codemirror : null;
		if (cm && typeof cm.setValue === 'function') {
			// Deliberately not setEditorValue(): this replaces the current
			// section's own content, so keeping the undo stack lets Cmd+Z revert
			// an AI edit. The stack only has to be cleared when the editor
			// switches to a *different* section, which is where undo would
			// otherwise paste the previous section's code.
			state.syncingEditors = true;
			cm.setValue(value);
			state.syncingEditors = false;
			if (typeof cm.refresh === 'function') {
				window.setTimeout(function() { cm.refresh(); }, 0);
			}
			return;
		}

		if (editorKey === 'html' && dom.textareaHtml) dom.textareaHtml.value = value;
		else if (editorKey === 'css' && dom.textareaCss) dom.textareaCss.value = value;
		else if (editorKey === 'js' && dom.textareaJs) dom.textareaJs.value = value;
	}

	/**
	 * Every section's code, labelled, for the assistant to read.
	 *
	 * The point is consistency: shown the rest of the page, a model reuses its
	 * class names, spacing scale and CSS variables instead of inventing a
	 * second design language halfway down.
	 */
	function buildPageContext() {
		var parts = [];

		state.sections.forEach(function(section, index) {
			var name = getSectionDisplayName(section, index);
			var head = '--- Section ' + (index + 1) + ': ' + name +
				(index === state.selectedIndex ? ' (the one I am editing)' : '') + ' ---';

			if (isForeign(section)) {
				parts.push(head + '\n[' + (section.blockName || 'block') + ', not editable here]');
				return;
			}

			var body = [];
			if (section.content) { body.push('HTML:\n' + section.content); }
			if (section.css) { body.push('CSS:\n' + section.css); }
			if (section.js) { body.push('JS:\n' + section.js); }

			parts.push(head + '\n' + (body.length ? body.join('\n\n') : '[empty]'));
		});

		return parts.join('\n\n');
	}

	function submitAiPrompt() {
		if (!config.aiEndpoint || !config.aiAction) {
			window.alert('AI is not configured. Add API keys in MD Settings > Page Blocks.');
			return;
		}

		if (state.aiBusy || state.aiAvailable === false) return;

		var prompt = dom.aiInput ? dom.aiInput.value.trim() : '';
		if (!prompt) return;

		// Clear input immediately
		if (dom.aiInput) dom.aiInput.value = '';

		if (dom.aiModelSelect) {
			state.aiModel = dom.aiModelSelect.value;
		}

		// Add user message to chat
		addAiMessage('user', prompt);

		var tab = state.aiSelection ? 'html' : getActiveTab();
		var fieldMap = { html: 'content', css: 'css', js: 'js' };
		var section = getCurrentSection();
		// Pinned now, used when the reply lands. A generation can run two
		// minutes; whatever is selected then is not necessarily what was asked
		// about.
		var reqUid = section ? section.uid : '';
		var reqTab = tab;
		var existing = section ? (section[fieldMap[tab]] || '') : '';
		var ctxHtml = section ? (section.content || '') : '';
		var ctxCss = section ? (section.css || '') : '';
		var selection = state.aiSelectionEditor === tab ? (state.aiSelection || '') : '';

		// Build conversation history for multi-turn (exclude current message)
		var history = [];
		for (var i = 0; i < state.aiMessages.length - 1; i++) {
			if (state.aiMessages[i].error) continue;
			history.push({
				role: state.aiMessages[i].role,
				content: state.aiMessages[i].content
			});
		}

		state.aiBusy = true;
		if (dom.aiGenerateButton) dom.aiGenerateButton.disabled = true;

		// Show thinking indicator
		var thinkingEl = document.createElement('div');
		thinkingEl.className = 'md-pb-ai-msg md-pb-ai-msg--thinking';
		thinkingEl.textContent = 'Thinking...';
		if (dom.aiMessages) {
			dom.aiMessages.appendChild(thinkingEl);
			dom.aiMessages.scrollTop = dom.aiMessages.scrollHeight;
		}

		var formData = new FormData();
		formData.append('action', config.aiAction);
		formData.append('post_id', String(config.postId || 0));
		formData.append('pb_nonce', config.saveNonce || '');
		formData.append('prompt', prompt);
		formData.append('tab', tab);
		formData.append('existing_code', existing);
		formData.append('selection', selection);
		formData.append('model', state.aiModel);
		formData.append('context_html', ctxHtml);
		formData.append('context_css', ctxCss);
		formData.append('page_url', config.viewPostUrl || '');
		formData.append('css_context', config.aiCssContext || '');
		formData.append('context_page', state.aiIncludePage ? buildPageContext() : '');
		formData.append('history', JSON.stringify(history));

		var xhr = new XMLHttpRequest();
		state.aiXhr = xhr;
		xhr.open('POST', config.aiEndpoint);
		xhr.timeout = 120000;

		function resetAiUi() {
			state.aiBusy = false;
			state.aiXhr = null;
			if (dom.aiGenerateButton) dom.aiGenerateButton.disabled = state.aiAvailable === false;
			if (thinkingEl && thinkingEl.parentNode) thinkingEl.remove();
			// Clear selection after first use
			state.aiSelection = '';
			state.aiSelectionEditor = null;
			if (dom.aiSelectionBadge) dom.aiSelectionBadge.style.display = 'none';
		}

		xhr.onload = function() {
			resetAiUi();

			var result;
			try {
				result = JSON.parse(xhr.responseText);
			} catch (e) {
				addAiError('Error: Invalid response from server.');
				return;
			}

			if (!result || !result.success) {
				var errMsg = (result && result.data && result.data.message) || 'Unknown error';
				addAiError('Error: ' + errMsg);
				return;
			}

			var code = result.data && result.data.code ? result.data.code : '';
			if (!code) {
				return;
			}

			// Applied rather than offered. Copying code out of a chat bubble
			// and into the editor beside it was work the builder can do, and
			// the preview updates on its own — which is the answer the author
			// actually wanted to look at. Undo is one click away.
			var result = applyAiCode(code, reqUid, reqTab);
			var undo = result && result.fields ? result : null;

			state.aiMessages.push({
				role: 'assistant',
				content: code,
				undo: undo,
				reason: result && result.reason || '',
				applied: undo ? undo.fields.slice() : []
			});
			renderAiMessages();
		};
		xhr.onerror = function() {
			resetAiUi();
			addAiError('Error: Network request failed.');
		};
		xhr.ontimeout = function() {
			resetAiUi();
			addAiError('Error: Request timed out. Try a shorter prompt or faster model.');
		};
		xhr.send(formData);
	}


	// -------------------------------------------------------------------------
	// Layout
	// -------------------------------------------------------------------------

	// -------------------------------------------------------------------------
	// HTML Snippet Insert / Wrap
	// -------------------------------------------------------------------------

	function insertHtmlSnippet(tag, selfClosing) {
		var editor = state.editors.html;
		var cm = editor && editor.codemirror ? editor.codemirror : null;

		if (!cm) {
			// Fallback for plain textarea
			if (dom.textareaHtml) {
				var ta = dom.textareaHtml;
				var start = ta.selectionStart;
				var end = ta.selectionEnd;
				var sel = ta.value.substring(start, end);
				var snippet = buildSnippet(tag, sel, selfClosing);
				ta.value = ta.value.substring(0, start) + snippet.text + ta.value.substring(end);
				ta.selectionStart = ta.selectionEnd = start + snippet.cursor;
				ta.focus();
				updateCurrentSectionField('content', ta.value);
			}
			return;
		}

		var sel = cm.getSelection();
		var snippet = buildSnippet(tag, sel, selfClosing);

		cm.replaceSelection(snippet.text, 'around');

		// Place cursor inside the tag
		var from = cm.getCursor('from');
		var lines = snippet.text.substring(0, snippet.cursor).split('\n');
		var cursorLine = from.line + lines.length - 1;
		var cursorCh = lines.length > 1 ? lines[lines.length - 1].length : from.ch + lines[0].length;
		cm.setCursor({ line: cursorLine, ch: cursorCh });
		cm.focus();
	}

	function buildSnippet(tag, selection, selfClosing) {
		var sel = selection || '';
		var text, cursor;

		if (selfClosing) {
			// e.g. <img src="" alt="">
			if (tag === 'img') {
				text = '<img src="" alt="' + sel + '">';
				cursor = 10; // inside src=""
			} else {
				text = '<' + tag + '>';
				cursor = text.length;
			}
			return { text: text, cursor: cursor };
		}

		switch (tag) {
			case 'a':
				if (sel) {
					text = '<a href="">' + sel + '</a>';
					cursor = 9; // inside href=""
				} else {
					text = '<a href="">\n\t\n</a>';
					cursor = 9;
				}
				break;

			case 'ul':
				if (sel) {
					// Wrap each line as <li>
					var ulItems = sel.split('\n').map(function(line) {
						var trimmed = line.trim();
						return trimmed ? '\t<li>' + trimmed + '</li>' : '';
					}).filter(Boolean).join('\n');
					text = '<ul>\n' + ulItems + '\n</ul>';
				} else {
					text = '<ul>\n\t<li></li>\n</ul>';
				}
				cursor = text.indexOf('</li>');
				break;

			case 'ol':
				if (sel) {
					var olItems = sel.split('\n').map(function(line) {
						var trimmed = line.trim();
						return trimmed ? '\t<li>' + trimmed + '</li>' : '';
					}).filter(Boolean).join('\n');
					text = '<ol>\n' + olItems + '\n</ol>';
				} else {
					text = '<ol>\n\t<li></li>\n</ol>';
				}
				cursor = text.indexOf('</li>');
				break;

			case 'section':
				if (sel) {
					text = '<section class="">\n' + sel + '\n</section>';
					cursor = 16; // inside class=""
				} else {
					text = '<section class="">\n\t\n</section>';
					cursor = 16;
				}
				break;

			case 'div':
				if (sel) {
					text = '<div class="">\n' + sel + '\n</div>';
					cursor = 12; // inside class=""
				} else {
					text = '<div class="">\n\t\n</div>';
					cursor = 12;
				}
				break;

			default:
				// h1, h2, h3, p, span, strong, em, etc.
				if (sel) {
					text = '<' + tag + '>' + sel + '</' + tag + '>';
				} else {
					text = '<' + tag + '></' + tag + '>';
				}
				cursor = tag.length + 2; // right after opening tag
				break;
		}

		return { text: text, cursor: cursor };
	}


	// -------------------------------------------------------------------------
	// Layout
	// -------------------------------------------------------------------------

	function setupLayout() {
		app.innerHTML = '';

		var shell = document.createElement('div');
		shell.className = 'md-pb-shell';
		shell.innerHTML = '' +
			'<div class="md-pb-topbar">' +
				'<div class="md-pb-topbar-left">' +
					'<div class="md-pb-brand">Page Blocks</div>' +
					'<span class="md-pb-divider" aria-hidden="true"></span>' +
					'<button type="button" class="md-pb-toggle-btn is-active" data-role="toggle-sections" aria-pressed="true">\u2630 Sections</button>' +
					'<button type="button" class="md-pb-toggle-btn" data-role="open-visual">Visual</button>' +
					'<button type="button" class="md-pb-toggle-btn is-active" data-role="toggle-code" aria-pressed="true">&lt;/&gt; Code</button>' +
					'<button type="button" class="md-pb-toggle-btn is-active" data-role="toggle-preview" aria-pressed="true">&#9655; Preview</button>' +
					'<button type="button" class="md-pb-toggle-btn" data-role="toggle-ai" aria-pressed="false">AI</button>' +
				'</div>' +
				'<div class="md-pb-topbar-actions">' +
					'<button type="button" class="md-pb-button md-pb-button-primary" data-role="apply">Save</button>' +
					'<button type="button" class="md-pb-button md-pb-button-preview" data-role="preview-frontend" title="Open a preview of this page with your unsaved changes">Preview</button>' +
				'</div>' +
				'<div class="md-pb-topbar-right">' +
					'<button type="button" class="md-pb-button" data-role="performance">Performance</button>' +
					(config.libraryEnabled && config.restUrl ? '<button type="button" class="md-pb-button" data-role="library" title="Section library">' + icon('books') + 'Library</button>' : '') +
					'<button type="button" class="md-pb-button" data-role="page-settings" title="Page settings, template, import and export">' + icon('settings') + 'Page Settings</button>' +
					'<button type="button" class="md-pb-button" data-role="shortcuts" title="Keyboard shortcuts" aria-label="Keyboard shortcuts">?</button>' +
					'<button type="button" class="md-pb-button" data-role="cancel">Close</button>' +
				'</div>' +
			'</div>' +
			'<div class="md-pb-main">' +
				'<aside class="md-pb-ai-panel" data-role="ai-panel">' +
					'<div class="md-pb-ai-header">' +
						'<span class="md-pb-ai-title">AI Assistant</span>' +
						'<div class="md-pb-ai-header-actions">' +
							'<button type="button" class="md-pb-icon-btn" data-role="ai-new-chat" title="New chat" aria-label="Start a new AI chat">' + icon('plus') + '</button>' +
							'<button type="button" class="md-pb-icon-btn" data-role="ai-close" title="Close" aria-label="Close AI Assistant">' + icon('x') + '</button>' +
						'</div>' +
					'</div>' +
					'<div class="md-pb-ai-model-row">' +
						'<select class="md-pb-ai-model-select" data-role="ai-model-select" aria-label="AI model"></select>' +
						'<button type="button" class="md-pb-ai-page-btn" data-role="ai-include-page" aria-pressed="false" ' +
							'title="Send every section\u2019s HTML, CSS and JS with the prompt">' + icon('stack-2') + 'Whole page</button>' +
						'<span class="md-pb-ai-selection-badge" data-role="ai-selection-badge" style="display:none">Selection</span>' +
					'</div>' +
					'<div class="md-pb-ai-messages" data-role="ai-messages"></div>' +
					'<div class="md-pb-ai-input-area">' +
						'<textarea class="md-pb-ai-input" data-role="ai-input" placeholder="Describe what to build or change..." rows="2" spellcheck="false" aria-label="Message to the AI Assistant"></textarea>' +
						'<button type="button" class="md-pb-ai-send-btn" data-role="ai-generate" title="Send (Enter)" aria-label="Send">' + icon('send') + '</button>' +
					'</div>' +
				'</aside>' +
				'<div class="md-pb-canvas-wrap">' +
					'<div class="md-pb-canvas-toolbar">' +
						(config.themePreviewUrl ? '<select data-role="preview-layout" aria-label="Preview layout">' +
							'<option value="theme">Theme layout</option><option value="interactive">Theme interactions</option>' +
							'<option value="content">Content only</option></select>' : '<span>Preview</span>') +
						'<div class="md-pb-viewport-controls">' +
							'<button type="button" class="md-pb-viewport-btn is-active" data-role="viewport-button" data-viewport="desktop" aria-pressed="true">Desktop</button>' +
							'<button type="button" class="md-pb-viewport-btn" data-role="viewport-button" data-viewport="992" aria-pressed="false">992</button>' +
							'<button type="button" class="md-pb-viewport-btn" data-role="viewport-button" data-viewport="768" aria-pressed="false">768</button>' +
							'<button type="button" class="md-pb-viewport-btn" data-role="viewport-button" data-viewport="480" aria-pressed="false">480</button>' +
							'<button type="button" class="md-pb-viewport-btn" data-role="viewport-button" data-viewport="360" aria-pressed="false">360</button>' +
						'</div>' +
					'</div>' +
					'<div class="md-pb-preview-status" data-role="preview-status" role="status" hidden>Preview could not refresh. Canvas editing is paused until it loads.<button type="button" data-role="retry-preview">Retry preview</button></div>' +
					'<iframe class="md-pb-preview-frame" sandbox="allow-scripts allow-same-origin" title="Page Blocks Preview"></iframe>' +
				'</div>' +
				'<aside class="md-pb-index">' +
					'<div class="md-pb-index-header">' +
						'<span>Sections</span>' +
						'<div class="md-pb-index-header-actions">' +
							'<span data-role="section-count">0</span>' +
						'</div>' +
					'</div>' +
					'<ul class="md-pb-index-list" data-role="index-list"></ul>' +
					'<div class="md-pb-section-tools" data-role="section-tools" aria-label="Selected section actions"><button type="button" data-role="copy-section" title="Copy section" aria-label="Copy section">Copy</button><button type="button" data-role="cut-section" title="Cut section" aria-label="Cut section">Cut</button><button type="button" data-role="paste-section" title="Paste" aria-label="Paste">Paste</button><button type="button" data-role="convert-section">Convert to Visual</button></div>' +
					'<div class="pb-canvas-inspector-mount" data-role="canvas-inspector"></div>' +
					'<button type="button" class="md-pb-add-section-btn" data-role="add-section">' + icon('plus') + 'Add Section</button>' +
					'<div class="md-pb-meta">' +
						'<div class="md-pb-meta-title">Active Section</div>' +
						'<input type="text" class="md-pb-meta-id" data-role="active-section-id" readonly>' +
						'<div class="md-pb-meta-classes" data-role="active-section-classes"></div>' +
					'</div>' +
				'</aside>' +
			'</div>' +
			'<div class="md-pb-splitter" data-role="splitter">' +
				'<button type="button" class="md-pb-splitter-handle" data-role="splitter-handle" title="Drag to resize preview and code" aria-label="Resize preview and code panels"></button>' +
			'</div>' +
			'<div class="md-pb-bottom">' +
				'<div class="md-pb-bottom-toolbar">' +
					'<div class="md-pb-bottom-title">Code</div>' +
					'<div class="md-pb-options">' +
						// "wpauto" was the name of the WordPress function, not of
						// anything the author is deciding.
						'<label class="md-pb-chip" title="Turns blank lines into paragraphs and runs any shortcodes in this section.">' +
							'<input type="checkbox" data-role="format"><span>Auto-format</span></label>' +
						'<label class="md-pb-chip" title="Run PHP in this section. The site has to allow PHP snippets.">' +
							'<input type="checkbox" data-role="php-exec"><span>Run PHP</span></label>' +
						'<label class="md-pb-chip" title="Save this section\u2019s CSS in its own file. The filename changes each time the page is saved.">' +
							'<input type="checkbox" data-role="css-file"><span>Load CSS from a file</span></label>' +
						'<label class="md-pb-chip" hidden title="Load without blocking the first render. Use for below-the-fold sections; keep hero and layout styles inline or non-deferred to avoid flashes and layout shifts.">' +
							'<input type="checkbox" data-role="css-defer"><span>Defer CSS</span></label>' +
						'<label class="md-pb-select-wrap" title="Where this section\u2019s JavaScript is placed on the page.">' +
							'<span class="md-pb-select-label">Script</span>' +
							'<select data-role="js-location"><option value="footer">In footer</option><option value="inline">Inline</option></select>' +
						'</label>' +
					'</div>' +
				'</div>' +
					'<div class="md-pb-code-wrap">' +
					'<div class="md-pb-code-grid">' +
						'<div class="md-pb-code-column">' +
							'<div class="md-pb-code-title md-pb-code-title-html">' +
								'<span>HTML</span>' +
								'<div class="md-pb-snippets" data-role="html-snippets">' +
									'<button type="button" class="md-pb-snippet-btn" data-tag="section" title="&lt;section&gt;">sec</button>' +
									'<button type="button" class="md-pb-snippet-btn" data-tag="div" title="&lt;div&gt;">div</button>' +
									'<button type="button" class="md-pb-snippet-btn" data-tag="h1" title="&lt;h1&gt;">h1</button>' +
									'<button type="button" class="md-pb-snippet-btn" data-tag="h2" title="&lt;h2&gt;">h2</button>' +
									'<button type="button" class="md-pb-snippet-btn" data-tag="h3" title="&lt;h3&gt;">h3</button>' +
									'<button type="button" class="md-pb-snippet-btn" data-tag="p" title="&lt;p&gt;">p</button>' +
									'<button type="button" class="md-pb-snippet-btn" data-tag="a" title="&lt;a&gt;">a</button>' +
									'<button type="button" class="md-pb-snippet-btn" data-tag="img" data-self-closing="1" title="&lt;img&gt;">img</button>' +
									'<button type="button" class="md-pb-snippet-btn" data-tag="ul" title="&lt;ul&gt;&lt;li&gt;">ul</button>' +
									'<button type="button" class="md-pb-snippet-btn" data-tag="ol" title="&lt;ol&gt;&lt;li&gt;">ol</button>' +
									'<button type="button" class="md-pb-snippet-btn" data-tag="span" title="&lt;span&gt;">span</button>' +
									'<button type="button" class="md-pb-snippet-btn" data-tag="strong" title="&lt;strong&gt;">b</button>' +
									'<button type="button" class="md-pb-snippet-btn" data-tag="em" title="&lt;em&gt;">i</button>' +
								'</div>' +
							'</div>' +
							'<div class="md-pb-code-pane"><textarea class="md-pb-code-textarea" data-role="textarea-html" spellcheck="false"></textarea></div>' +
						'</div>' +
						// CSS and JS were stacked in one column behind a swap
						// button, which meant a section's JavaScript was never
						// on screen unless you went looking for it. Three
						// columns, all visible.
						'<div class="md-pb-code-column md-pb-code-column--css">' +
							'<div class="md-pb-code-title"><span data-role="right-pane-label">CSS</span></div>' +
							'<div class="md-pb-code-pane md-pb-code-pane--css"><textarea class="md-pb-code-textarea" data-role="textarea-css" spellcheck="false"></textarea></div>' +
						'</div>' +
						'<div class="md-pb-code-column md-pb-code-column--js">' +
							'<div class="md-pb-code-title"><span>JS</span></div>' +
							'<div class="md-pb-code-pane md-pb-code-pane--js"><textarea class="md-pb-code-textarea" data-role="textarea-js" spellcheck="false"></textarea></div>' +
						'</div>' +
					'</div>' +
				'</div>' +
			'</div>' +
			'<div class="md-pb-statusbar">' +
				'<div><span class="md-pb-live-dot"></span><span data-role="preview-label">Live preview</span></div>' +
				'<div data-role="save-status" role="status" aria-live="polite"></div>' +
				'<div data-role="status-count">0/0 sections</div>' +
			'</div>';

		app.appendChild(shell);

		dom.shell = shell;
		dom.previewFrame = shell.querySelector('.md-pb-preview-frame');
		['html','css','js'].forEach(function(key) { var textarea=shell.querySelector('[data-role="textarea-' + key + '"]'); if (textarea) textarea.setAttribute('aria-label',key.toUpperCase() + ' source'); });
		dom.previewStatus = shell.querySelector('[data-role="preview-status"]'); dom.previewLabel = shell.querySelector('[data-role="preview-label"]');
		dom.previewLayout = shell.querySelector('[data-role="preview-layout"]');
		dom.canvasWrap = shell.querySelector('.md-pb-canvas-wrap');
		dom.canvasInspector = shell.querySelector('[data-role="canvas-inspector"]');
		dom.sectionTools = shell.querySelector('[data-role="section-tools"]');
		[['copy-section','copy',function(){copySection(false);} ],['cut-section','cut',function(){copySection(true);} ],['paste-section','clipboard',function(){pasteWorkspace();} ],['convert-section',null,convertSelectedSection]].forEach(function(item){var b=dom.sectionTools.querySelector('[data-role="'+item[0]+'"]');if(item[1] && config.icons && config.icons[item[1]])b.innerHTML=config.icons[item[1]];b.addEventListener('click',item[2]);});
		dom.indexList = shell.querySelector('[data-role="index-list"]');
		dom.sectionCount = shell.querySelector('[data-role="section-count"]');
		dom.textareaHtml = shell.querySelector('[data-role="textarea-html"]');
		dom.textareaCss = shell.querySelector('[data-role="textarea-css"]');
		dom.textareaJs = shell.querySelector('[data-role="textarea-js"]');
		dom.rightPaneLabel = shell.querySelector('[data-role="right-pane-label"]');
		dom.swapRightPaneButton = shell.querySelector('[data-role="swap-right-pane"]');
		dom.jsLocation = shell.querySelector('[data-role="js-location"]');
		dom.format = shell.querySelector('[data-role="format"]');
		dom.phpExec = shell.querySelector('[data-role="php-exec"]');
		dom.cssFile = shell.querySelector('[data-role="css-file"]');
		dom.cssDefer = shell.querySelector('[data-role="css-defer"]');
		dom.applyButton = shell.querySelector('[data-role="apply"]');
		dom.previewFrontendButton = shell.querySelector('[data-role="preview-frontend"]');
		dom.cancelButton = shell.querySelector('[data-role="cancel"]');
		dom.addSectionButton = shell.querySelector('[data-role="add-section"]');
		dom.toggleCodeButton = shell.querySelector('[data-role="toggle-code"]');
		dom.openVisualButton = shell.querySelector('[data-role="open-visual"]');
		dom.togglePreviewButton = shell.querySelector('[data-role="toggle-preview"]');
		dom.toggleSectionsButton = shell.querySelector('[data-role="toggle-sections"]');
		dom.activeSectionId = shell.querySelector('[data-role="active-section-id"]');
		dom.activeSectionClasses = shell.querySelector('[data-role="active-section-classes"]');
		dom.statusCount = shell.querySelector('[data-role="status-count"]');
		dom.saveStatus = shell.querySelector('[data-role="save-status"]');
		dom.splitter = shell.querySelector('[data-role="splitter"]');
		dom.splitterHandle = shell.querySelector('[data-role="splitter-handle"]');
		dom.bottom = shell.querySelector('.md-pb-bottom');
		dom.viewportButtons = Array.prototype.slice.call(shell.querySelectorAll('[data-role="viewport-button"]'));
		dom.toggleAiButton = shell.querySelector('[data-role="toggle-ai"]');
		// dom.aiBar removed — replaced by dom.aiPanel
		dom.aiInput = shell.querySelector('[data-role="ai-input"]');
		dom.aiModelSelect = shell.querySelector('[data-role="ai-model-select"]');
		dom.aiSelectionBadge = shell.querySelector('[data-role="ai-selection-badge"]');
		dom.aiIncludePageButton = shell.querySelector('[data-role="ai-include-page"]');
		dom.aiStatus = shell.querySelector('[data-role="ai-status"]');
		dom.aiGenerateButton = shell.querySelector('[data-role="ai-generate"]');
		dom.aiCloseButton = shell.querySelector('[data-role="ai-close"]');
		dom.aiNewChatButton = shell.querySelector('[data-role="ai-new-chat"]');
		dom.aiPanel = shell.querySelector('[data-role="ai-panel"]');
		dom.aiMessages = shell.querySelector('[data-role="ai-messages"]');
		dom.libraryButton = shell.querySelector('[data-role="library"]');
		dom.pageSettingsButton = shell.querySelector('[data-role="page-settings"]');
		dom.performanceButton = shell.querySelector('[data-role="performance"]');
		dom.shortcutsButton = shell.querySelector('[data-role="shortcuts"]');
		dom.htmlSnippets = shell.querySelector('[data-role="html-snippets"]');

		if (config.icons) {
			[['open-visual','layout','Visual'],['toggle-code','code','Code'],['toggle-sections','layout-sidebar','Sections'],['toggle-preview','eye','Preview'],['page-settings','settings','Page settings'],['cancel','x','Close']].forEach(function(item) {
				var control = shell.querySelector('[data-role="' + item[0] + '"]');
				if (control) { control.innerHTML = icon(item[1]) + '<span>' + item[2] + '</span>'; control.setAttribute('aria-label', item[2]); }
			});
		}
		populateAiModelSelect();
		renderAiMessages();
		applyPreviewViewport();
		setBottomHeight(state.bottomHeight);
		setRightPaneMode(state.rightPaneMode);
		updatePanelVisibility();
	}


	// -------------------------------------------------------------------------
	// Events
	// -------------------------------------------------------------------------

	function bindButtonActivation(button, handler) {
		if (!button) {
			return;
		}
		var lastActivationAt = 0;

		function runHandler() {
			var now = Date.now();
			if (now - lastActivationAt < 220) {
				return;
			}
			lastActivationAt = now;
			handler();
		}

		button.addEventListener('click', function(event) {
			event.preventDefault();
			runHandler();
		});

		button.addEventListener('pointerup', function(event) {
			if (event.button !== 0) {
				return;
			}
			event.preventDefault();
			runHandler();
		});
	}

	/**
	 * Section reordering.
	 *
	 * This was HTML5 drag-and-drop on the <li>. Every row is covered by the
	 * name <button> and the action buttons, and a mousedown on a form control
	 * does not start its draggable ancestor's drag, so in practice only the
	 * 14px grip could move a section and a grab anywhere else did nothing.
	 * Pointer events make the whole row a handle (the action buttons excepted,
	 * so they still click), drag every kind of section including the locked
	 * ones, and work with a pen as well as a mouse. On touch the row keeps its
	 * scroll gesture and the grip is the handle, which is what the grip's
	 * touch-action: none is for.
	 */
	function setupSectionDragging() {
		var list = dom.indexList;
		if (!list) {
			return;
		}

		var DRAG_THRESHOLD = 4;
		var drag = null;

		function items() {
			return list.querySelectorAll('.md-pb-index-item');
		}

		function clearDropMarkers() {
			Array.prototype.forEach.call(items(), function(node) {
				node.classList.remove('is-drop-before', 'is-drop-after');
			});
		}

		// Where the row would land, expressed as an insertion point in
		// 0..length rather than an index, so dropping past the last row is
		// as expressible as dropping between two.
		function insertionPointAt(clientY) {
			var rows = items();
			for (var i = 0; i < rows.length; i++) {
				var rect = rows[i].getBoundingClientRect();
				if (clientY < rect.top + (rect.height / 2)) {
					return i;
				}
			}
			return rows.length;
		}

		function paintDropMarker(insertAt) {
			clearDropMarkers();
			var rows = items();
			if (!rows.length) {
				return;
			}
			if (insertAt >= rows.length) {
				rows[rows.length - 1].classList.add('is-drop-after');
			} else {
				rows[insertAt].classList.add('is-drop-before');
			}
		}

		// A long section list scrolls, so a drag has to be able to reach the
		// rows that are off-screen when it starts.
		function autoScroll(clientY) {
			var rect = list.getBoundingClientRect();
			if (clientY < rect.top + 28) {
				list.scrollTop -= 12;
			} else if (clientY > rect.bottom - 28) {
				list.scrollTop += 12;
			}
		}

		function finishDrag(commit) {
			if (!drag) {
				return;
			}

			var active   = drag.active;
			var from     = drag.index;
			var insertAt = drag.insertAt;

			if (drag.item) {
				drag.item.classList.remove('is-dragging');
			}
			list.classList.remove('is-dragging-section');
			clearDropMarkers();
			drag = null;

			if (!active) {
				return;
			}

			// The drag ends in a click on whatever is under the pointer. Left
			// alone it would select or rename the row that was just moved.
			var suppress = function(event) {
				event.stopPropagation();
				event.preventDefault();
				window.removeEventListener('click', suppress, true);
			};
			window.addEventListener('click', suppress, true);
			// A drag that ends where no click follows must not leave the
			// suppressor armed for the next one.
			window.setTimeout(function() {
				window.removeEventListener('click', suppress, true);
			}, 0);

			if (!commit || 'number' !== typeof insertAt) {
				return;
			}

			var to = insertAt > from ? insertAt - 1 : insertAt;
			if (to !== from) {
				reorderSections(from, to);
			}
		}

		list.addEventListener('pointerdown', function(event) {
			if (0 !== event.button || (navigatorPanel && navigatorPanel.filtered())) {
				return;
			}

			var target = event.target instanceof HTMLElement ? event.target : null;
			if (!target) {
				return;
			}

			// The row controls and an open rename field keep their own
			// behaviour; everything else in the row starts a drag.
			if (target.closest('.md-pb-index-item-actions, input')) {
				return;
			}

			var item = target.closest('.md-pb-index-item');
			if (!item) {
				return;
			}

			var index = parseInt(item.getAttribute('data-index') || '', 10);
			if (Number.isNaN(index)) {
				return;
			}

			drag = {
				index: index,
				item: item,
				startY: event.clientY,
				pointerId: event.pointerId,
				active: false,
				insertAt: null
			};
		});

		list.addEventListener('pointermove', function(event) {
			if (!drag) {
				return;
			}

			if (!drag.active) {
				if (Math.abs(event.clientY - drag.startY) < DRAG_THRESHOLD) {
					return;
				}

				drag.active = true;
				drag.item.classList.add('is-dragging');
				list.classList.add('is-dragging-section');
				state.dragIndex = drag.index;

				// Keeps the gesture alive when the pointer leaves the list,
				// and stops the row's own scroll/selection from taking over.
				try {
					list.setPointerCapture(drag.pointerId);
				} catch (error) {
					// capture unsupported; the window listeners below still fire
				}
			}

			event.preventDefault();
			autoScroll(event.clientY);
			drag.insertAt = insertionPointAt(event.clientY);
			paintDropMarker(drag.insertAt);
		});

		list.addEventListener('pointerup', function() {
			finishDrag(true);
			state.dragIndex = null;
		});

		list.addEventListener('pointercancel', function() {
			finishDrag(false);
			state.dragIndex = null;
		});

		// A pointerup that lands outside the list still ends the drag.
		window.addEventListener('pointerup', function() {
			if (drag) {
				finishDrag(true);
				state.dragIndex = null;
			}
		});

		list.addEventListener('keydown', function(event) {
			if ('Escape' === event.key && drag && drag.active) {
				event.preventDefault();
				finishDrag(false);
				state.dragIndex = null;
			}
		});
	}

	function setupResizeEvents() {
		if (!dom.bottom && !dom.splitterHandle) {
			return;
		}

		function onPointerMove(event) {
			if (!state.resizeActive || event.pointerId !== state.resizePointerId) {
				return;
			}

			var delta = state.resizeStartY - event.clientY;
			setBottomHeight(state.resizeStartHeight + delta);
		}

		function onPointerEnd(event) {
			if (!state.resizeActive || event.pointerId !== state.resizePointerId) {
				return;
			}

			state.resizeActive = false;
			state.resizePointerId = null;
			dom.shell.classList.remove('is-resizing');

			window.removeEventListener('pointermove', onPointerMove);
			window.removeEventListener('pointerup', onPointerEnd);
			window.removeEventListener('pointercancel', onPointerEnd);
		}

		if (dom.splitterHandle) {
			dom.splitterHandle.addEventListener('pointerdown', function(event) {
				if (event.button !== 0) {
					return;
				}

				event.preventDefault();
				state.resizeActive = true;
				state.resizePointerId = event.pointerId;
				state.resizeStartY = event.clientY;
				state.resizeStartHeight = state.bottomHeight;
				dom.shell.classList.add('is-resizing');

				window.addEventListener('pointermove', onPointerMove);
				window.addEventListener('pointerup', onPointerEnd);
				window.addEventListener('pointercancel', onPointerEnd);
			});
		}

		if (dom.splitter) {
			dom.splitter.addEventListener('pointerdown', function(event) {
				if (event.button !== 0) {
					return;
				}

				event.preventDefault();
				state.resizeActive = true;
				state.resizePointerId = event.pointerId;
				state.resizeStartY = event.clientY;
				state.resizeStartHeight = state.bottomHeight;
				dom.shell.classList.add('is-resizing');

				window.addEventListener('pointermove', onPointerMove);
				window.addEventListener('pointerup', onPointerEnd);
				window.addEventListener('pointercancel', onPointerEnd);
			});
		}

		window.addEventListener('resize', function() {
			setBottomHeight(state.bottomHeight, useNavigator);
			applyPreviewViewport();
		});
	}

	function setupEvents() {
		shellPreviewRetry();
		if (dom.previewLayout) {
			dom.previewLayout.addEventListener('change', function() {
				state.previewLayout = dom.previewLayout.value;
				state.previewRequestId++;
				queuePreviewRender(0, true);
			});
		}
		dom.openVisualButton.addEventListener('click', function() {
			state.visualMode = true; state.showCode = false; state.showPreview = true; state.showSidebar = true;
			updatePanelVisibility(); if (canvasEditor) canvasEditor.render(); queuePreviewRender(0, true);
		});
		dom.performanceButton.addEventListener('click', function() {
			if (window.gtPbPerformance) window.gtPbPerformance.open({ endpoint: config.saveEndpoint, postId: config.postId, nonce: config.saveNonce }, getApplyPayloadSections(), dom.performanceButton);
		});
		dom.addSectionButton.addEventListener('click', openSectionPicker);

		bindButtonActivation(dom.cancelButton, activateCancel);
		bindButtonActivation(dom.applyButton, activateApply);

		if (dom.previewFrontendButton) {
			dom.previewFrontendButton.addEventListener('click', openUnsavedPreview);
			if (!config.themePreviewUrl && !useNavigator) {
				dom.previewFrontendButton.textContent = 'View saved page';
				dom.previewFrontendButton.title = 'Open the saved page. Save first to see your changes there.';
			}
		}

		if (dom.toggleCodeButton) {
			dom.toggleCodeButton.addEventListener('click', function() {
				state.showCode = state.visualMode ? true : !state.showCode;
				state.visualMode = false;
				updatePanelVisibility(); if (canvasEditor) { canvasEditor.render(); canvasEditor.sync(); }
			});
		}

		if (dom.togglePreviewButton) {
			dom.togglePreviewButton.addEventListener('click', function() {
				state.showPreview = !state.showPreview;
				updatePanelVisibility();
			});
		}

		if (dom.toggleSectionsButton) {
			dom.toggleSectionsButton.addEventListener('click', function() {
				state.showSidebar = !state.showSidebar;
				updatePanelVisibility();
			});
		}

		if (dom.swapRightPaneButton) {
			dom.swapRightPaneButton.addEventListener('click', function() {
				setRightPaneMode(getNextRightPaneMode());
			});
		}

		if (dom.toggleAiButton) {
			dom.toggleAiButton.addEventListener('click', function() {
				captureSelectionAndOpenPrompt();
			});
		}

		if (dom.aiGenerateButton) {
			dom.aiGenerateButton.addEventListener('click', function() {
				submitAiPrompt();
			});
		}

		if (dom.aiCloseButton) {
			dom.aiCloseButton.addEventListener('click', function() {
				toggleAiPanel(false);
			});
		}

		if (dom.aiNewChatButton) {
			dom.aiNewChatButton.addEventListener('click', function() {
				startNewAiChat();
			});
		}

		if (dom.aiInput) {
			dom.aiInput.addEventListener('keydown', function(event) {
				// Enter sends, Shift+Enter inserts newline
				if (event.key === 'Enter' && !event.shiftKey) {
					event.preventDefault();
					submitAiPrompt();
				}
				if (event.key === 'Escape') {
					event.preventDefault();
					toggleAiPanel(false);
				}
			});
		}

		if (dom.aiModelSelect) {
			dom.aiModelSelect.addEventListener('change', function() {
				state.aiModel = dom.aiModelSelect.value;
			});
		}

		if (dom.aiIncludePageButton) {
			dom.aiIncludePageButton.addEventListener('click', function() {
				state.aiIncludePage = !state.aiIncludePage;
				dom.aiIncludePageButton.classList.toggle('is-active', state.aiIncludePage);
				dom.aiIncludePageButton.setAttribute('aria-pressed', state.aiIncludePage ? 'true' : 'false');
			});
		}

		// Library
		if (dom.libraryButton) {
			dom.libraryButton.addEventListener('click', function() {
				showLibraryDialog();
			});
		}

		// Page settings — template, title, slug, import and export
		if (dom.pageSettingsButton) {
			dom.pageSettingsButton.addEventListener('click', function() {
				showPageSettingsDialog();
			});
		}

		// Shortcuts overlay
		if (dom.shortcutsButton) {
			dom.shortcutsButton.addEventListener('click', function() {
				showShortcutsOverlay();
			});
		}

		// HTML snippet buttons
		if (dom.htmlSnippets) {
			dom.htmlSnippets.addEventListener('click', function(e) {
				var btn = e.target.closest('.md-pb-snippet-btn');
				if (!btn) return;
				var tag = btn.getAttribute('data-tag');
				if (!tag) return;
				insertHtmlSnippet(tag, !!btn.getAttribute('data-self-closing'));
			});
		}

		if (Array.isArray(dom.viewportButtons)) {
			dom.viewportButtons.forEach(function(button) {
				button.addEventListener('click', function() {
					var viewport = button.getAttribute('data-viewport') || 'desktop';
					state.previewViewport = viewport;
					applyPreviewViewport();
				});
			});
		}

		dom.jsLocation.addEventListener('change', function(event) {
			updateCurrentSectionField('jsLocation', event.target.value === 'inline' ? 'inline' : 'footer');
		});

		dom.format.addEventListener('change', function(event) {
			updateCurrentSectionField('format', !!event.target.checked);
		});

		dom.phpExec.addEventListener('change', function(event) {
			updateCurrentSectionField('phpExec', !!event.target.checked);
		});
		dom.cssFile.addEventListener('change', function(event) {
			updateCurrentSectionField('cssOutput', event.target.checked ? 'file' : 'inline');
			dom.cssDefer.closest('label').hidden = !event.target.checked;
		});
		dom.cssDefer.addEventListener('change', function(event) {
			updateCurrentSectionField('cssDefer', !!event.target.checked);
		});

		// Keyboard shortcuts
		document.addEventListener('keydown', function(event) {
			var target = event.target;
			var tagName = target && target.tagName ? String(target.tagName).toLowerCase() : '';
			var isInputTarget = !!(
				target &&
				(
					tagName === 'textarea' ||
					tagName === 'select' ||
					(tagName === 'input' && target.type !== 'checkbox') ||
					// A tagName test misses both a contenteditable host and
					// CodeMirror, whose editing surface is a styled div.
					target.isContentEditable === true ||
					(target.closest && target.closest('.CodeMirror'))
				)
			);
			var isMeta = !!(event.metaKey || event.ctrlKey);
			var key = String(event.key || '').toLowerCase();

			if (event.key === 'Escape') {
				if (state.aiOpen) {
					event.preventDefault();
					toggleAiPanel(false);
				}
				return;
			}

			if (isMeta && key === 'k') {
				event.preventDefault();
				captureSelectionAndOpenPrompt();
				return;
			}

			if (isMeta && key === 's') {
				event.preventDefault();
				activateApply();
				return;
			}

			// Everything below this line acts on the document rather than on
			// what you are typing into. The bail used to sit at the very end of
			// this handler, underneath the duplicate and delete branches, so
			// Cmd+D and Cmd+Backspace inside a code pane duplicated or deleted
			// the whole section - permanently, with no undo anywhere - while
			// the guard that existed to prevent exactly that could never fire.
			//
			// Escape, Cmd+S and Cmd+K stay above: all three are non-destructive
			// and meaningful while typing.
			if (isInputTarget) {
				return;
			}

			if (isMeta && !event.altKey && (key === 'z' || (key === 'y' && !event.shiftKey))) {
				// Below the isInputTarget bail on purpose: inside a code pane
				// Cmd+Z belongs to CodeMirror. Out here it owns the document.
				event.preventDefault();
				if (event.shiftKey || key === 'y') {
					redoDocument();
				} else {
					undoDocument();
				}
				return;
			}

			// Section commands use Alt+Shift (Option+Shift on a Mac) and the
			// physical key: Cmd+N and Cmd+D belong to the browser, Cmd+B is Bold
			// while editing text, and Cmd+Backspace deleted a whole section on
			// a stray keystroke. Option changes event.key on a Mac, so read
			// event.code.
			var sectionKey = event.altKey && event.shiftKey && !isMeta ? String(event.code || '') : '';

			if (sectionKey === 'KeyV') {
				event.preventDefault();
				var viewports = ['desktop', '992', '768', '480', '360'];
				var currentIdx = viewports.indexOf(state.previewViewport);
				var nextIdx = (currentIdx + 1) % viewports.length;
				state.previewViewport = viewports[nextIdx];
				applyPreviewViewport();
				return;
			}

			if (sectionKey === 'KeyN') {
				event.preventDefault();
				openSectionPicker();
				return;
			}

			if (sectionKey === 'KeyD') {
				event.preventDefault();
				duplicateSection(state.selectedIndex);
				return;
			}

			if (sectionKey === 'Backspace' || sectionKey === 'Delete') {
				event.preventDefault();
				// No confirm here: the section goes, and Undo is one click away
				// in the notice and on Cmd+Z.
				var removed = getSectionDisplayName(getCurrentSection(), state.selectedIndex);
				if (deleteSection(state.selectedIndex, false, true)) showUndoNotice('Deleted ' + removed + '.');
				return;
			}

			if (event.altKey && !isMeta && key === 'arrowup') {
				event.preventDefault();
				reorderSections(state.selectedIndex, Math.max(0, state.selectedIndex - 1));
				return;
			}

			if (event.altKey && !isMeta && key === 'arrowdown') {
				event.preventDefault();
				reorderSections(state.selectedIndex, Math.min(state.sections.length - 1, state.selectedIndex + 1));
				return;
			}

			if (event.altKey && !isMeta && key === '1') {
				event.preventDefault();
				focusEditor('html');
				return;
			}

			if (event.altKey && !isMeta && key === '2') {
				event.preventDefault();
				focusEditor('css');
				return;
			}

			if (event.altKey && !isMeta && key === '3') {
				event.preventDefault();
				focusEditor('js');
				return;
			}

		});

		// Section list click delegation
		dom.indexList.addEventListener('click', function(event) {
			if (useNavigator) return;
			var target = event.target;
			if (!(target instanceof HTMLElement) && !(target instanceof SVGElement)) {
				return;
			}

			// Find the closest element with data-action (handles SVG icon clicks)
			var actionEl = target.closest('[data-action]');
			if (!actionEl) {
				return;
			}

			var action = actionEl.getAttribute('data-action');
			var index = parseInt(actionEl.getAttribute('data-index') || '', 10);

			if (!action || Number.isNaN(index)) {
				return;
			}

			if (action === 'select') {
				selectSection(index);
				return;
			}

			if (action === 'duplicate') {
				duplicateSection(index);
				return;
			}

			if (action === 'delete') {
				deleteSection(index);
				return;
			}

			if (action === 'collapse') {
				toggleCollapse(index);
			}
		});

		// Arrow key navigation in section list
		dom.indexList.addEventListener('keydown', function(event) {
			if (useNavigator) {
				if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
				var rows = Array.from(dom.indexList.querySelectorAll('[data-action="select"]'));
				var current = rows.indexOf(event.target);
				if (current < 0) return;
				var next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
					: Math.min(rows.length - 1, Math.max(0, current + (event.key === 'ArrowUp' ? -1 : 1)));
				event.preventDefault();
				rows[next].click();
				navigatorPanel.focusSelection();
				return;
			}
			var item = event.target;
			if (!(item instanceof HTMLElement)) {
				return;
			}

			var index = parseInt(item.getAttribute('data-index') || '', 10);
			if (Number.isNaN(index)) {
				return;
			}

			if (event.key === 'ArrowUp') {
				event.preventDefault();
				selectSection(index - 1);
				return;
			}

			if (event.key === 'ArrowDown') {
				event.preventDefault();
				selectSection(index + 1);
				return;
			}

			if (event.altKey && event.shiftKey && event.code === 'KeyD') {
				event.preventDefault();
				event.stopPropagation();
				duplicateSection(index);
			}
		});

		document.addEventListener('keydown',function(event){var node=event.target;if(!(event.metaKey||event.ctrlKey)||event.altKey||node && (node.closest && node.closest('input,textarea,select,[contenteditable="true"],.CodeMirror') || node.isContentEditable))return;var key=event.key.toLowerCase();if(key==='c'||key==='x'){event.preventDefault();if(state.visualMode && canvasEditor && !(node.closest && node.closest('.md-pb-index-list,.md-pb-section-tools')))canvasEditor.copySelection(key==='x');else copySection(key==='x');}});
		document.addEventListener('paste',function(event){var node=event.target;if(node && (node.closest && node.closest('input,textarea,select,[contenteditable="true"],.CodeMirror') || node.isContentEditable))return;var text=event.clipboardData && event.clipboardData.getData('text/plain');if(window.gtPbCanvasClipboard && window.gtPbCanvasClipboard.decode(text)){event.preventDefault();pasteWorkspace(text);}});
		setupSectionDragging();
		setupResizeEvents();
	}
	function shellPreviewRetry() { var retry = dom.shell.querySelector('[data-role="retry-preview"]'); if (retry) retry.addEventListener('click',function() { queuePreviewRender(0,true); }); }


	// -------------------------------------------------------------------------
	// Initialize
	// -------------------------------------------------------------------------

	// -------------------------------------------------------------------------
	// Keyboard Shortcuts Overlay
	// -------------------------------------------------------------------------

	/** The one close control every builder dialog uses. */
	function modalCloseButton(label, attributes) {
		return '<button type="button" class="md-pb-icon-btn md-pb-modal-close" ' + attributes + ' aria-label="' + escapeAttribute(label) + '" title="Close">' + icon('x') + '</button>';
	}

	function showShortcutsOverlay() {
		var existing = document.getElementById('md-pb-shortcuts-overlay');
		if (existing) {
			existing.remove();
			return;
		}

		var overlay = document.createElement('div');
		overlay.id = 'md-pb-shortcuts-overlay';
		overlay.className = 'md-pb-modal-overlay';

		var isMac = navigator.platform.indexOf('Mac') !== -1;
		var mod = isMac ? '\u2318' : 'Ctrl';

		var alt = isMac ? '\u2325' : 'Alt';
		var shift = isMac ? '\u21e7' : 'Shift';
		var shortcuts = [
			[mod + '+S', 'Save'],
			[mod + '+Z', 'Undo'],
			[mod + '+' + shift + '+Z' + (isMac ? '' : ' / Ctrl+Y'), 'Redo'],
			[mod + '+K', 'Open the AI Assistant'],
			[alt + '+' + shift + '+N', 'Add a section after the current one'],
			[alt + '+' + shift + '+D', 'Duplicate section'],
			[alt + '+' + shift + '+Backspace', 'Delete section (Undo brings it back)'],
			[mod + '+C', 'Copy selected element or section'],
			[mod + '+X', 'Cut selected element or section'],
			[mod + '+V', 'Paste copied elements or sections'],
			[alt + '+' + shift + '+V', 'Cycle preview width'],
			[alt + '+\u2191', 'Move section up'],
			[alt + '+\u2193', 'Move section down'],
			[alt + '+1', 'Focus HTML editor'],
			[alt + '+2', 'Focus CSS editor'],
			[alt + '+3', 'Focus JS editor'],
			['Enter', 'Keep a text edit on the canvas'],
			['Escape', 'Cancel a text edit, close AI and dialogs']
		];

		var rows = shortcuts.map(function(s) {
			return '<tr><td class="md-pb-kbd-cell"><kbd class="md-pb-kbd">' + s[0] + '</kbd></td>' +
				'<td class="md-pb-kbd-label">' + s[1] + '</td></tr>';
		}).join('');

		overlay.innerHTML = '<div class="md-pb-modal" role="dialog" aria-modal="true" aria-labelledby="md-pb-shortcuts-title">' +
			'<div class="md-pb-modal-header">' +
				'<h2 class="md-pb-modal-title" id="md-pb-shortcuts-title">Keyboard shortcuts</h2>' +
				modalCloseButton('Close keyboard shortcuts', 'id="md-pb-shortcuts-close"') +
			'</div>' +
			'<div class="md-pb-modal-body"><table class="md-pb-kbd-table">' + rows + '</table></div>' +
			'</div>';

		document.body.appendChild(overlay);

		function closeOverlay() {
			overlay.remove();
			document.removeEventListener('keydown', escHandler);
		}

		function escHandler(e) {
			if (e.key === 'Escape') {
				closeOverlay();
			}
		}

		overlay.addEventListener('click', function(e) {
			if (e.target === overlay || (e.target.closest && e.target.closest('#md-pb-shortcuts-close'))) {
				closeOverlay();
			}
		});

		document.addEventListener('keydown', escHandler);
	}


	// -------------------------------------------------------------------------
	// Section Library
	// -------------------------------------------------------------------------

	/** Static, isolated library preview. Never request the executable render endpoint. */
	function libraryPreviewDocument(item) {
		var template = document.createElement('template');
		template.innerHTML = String(item.content || '').replace(/<\?[\s\S]*?\?>/g, '');
		template.content.querySelectorAll('script,style,link,meta,base,iframe,object,embed,form,input,button,textarea,select').forEach(function(node) { node.remove(); });
		template.content.querySelectorAll('*').forEach(function(node) {
			Array.prototype.slice.call(node.attributes).forEach(function(attribute) {
				if (/^on/i.test(attribute.name) || /^(?:href|xlink:href|srcdoc|autofocus|contenteditable|target|formaction)$/i.test(attribute.name)) node.removeAttribute(attribute.name);
			});
		});
		// A literal '<' must not close the style element, even in authored comments.
		var css = String(item.css || '').replace(/</g, '\\3c ');
		// Theme stylesheets from this site only, so the preview uses the
		// page's own fonts and colors without opening it to anything else.
		var origins = [], links = '', theme = themePreviewStyles();
		theme.styleUrls.forEach(function(url) {
			try {
				var parsed = new window.URL(url, window.location.href);
				if (parsed.origin !== window.location.origin) return;
				if (origins.indexOf(parsed.origin) === -1) origins.push(parsed.origin);
				links += '<link rel="stylesheet" href="' + escapeAttribute(parsed.href) + '">';
			} catch (error) {}
		});
		var allowed = origins.join(' ');
		var inline = theme.inlineStyles.map(function(style) { return '<style>' + escapeClosingTag(style, 'style') + '</style>'; }).join('');
		return '<!doctype html><html><head><meta charset="utf-8">' +
			'<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'none\'; style-src \'unsafe-inline\'' + (allowed ? ' ' + allowed : '') + '; img-src https: http: data:; font-src ' + (allowed ? allowed + ' data:' : '\'none\'') + '; base-uri \'none\'; form-action \'none\'">' +
			(links ? '' : '<style>html{background:#fff;color:#202020;font:16px/1.5 system-ui,sans-serif}</style>') + links + inline +
			'<style>html{background:#fff}body{margin:0;padding:24px;overflow-wrap:anywhere}*,*:before,*:after{box-sizing:border-box}img,video,svg{max-width:100%;height:auto}</style>' +
			'<style>' + css + '</style></head><body class="' + escapeAttribute(theme.bodyClasses.join(' ')) + '">' + template.innerHTML + '</body></html>';
	}

	/**
	 * The stylesheets the theme preview is using right now: linked sheets and
	 * the theme's inline styles (fonts, global style variables), without the
	 * builder's own. Falls back to the configured preview assets.
	 */
	function themePreviewStyles() {
		var doc = previewDocument();
		var result = { styleUrls: [], inlineStyles: [], bodyClasses: previewBodyClasses() };
		if (doc && doc.head) {
			Array.prototype.forEach.call(doc.querySelectorAll('link[rel~="stylesheet"][href], style'), function(node) {
				if (node.tagName === 'LINK') { if (!node.disabled && result.styleUrls.indexOf(node.href) === -1) result.styleUrls.push(node.href); return; }
				var id = node.id || '', css = node.textContent || '';
				if (/^(md-pb-|gt-page-block-css|pbv-)/.test(id) || /pb-canvas|data-pb-|data-pbv|contenteditable/.test(css)) return;
				result.inlineStyles.push(css);
			});
			var classes = String(doc.body.className || '').split(/\s+/).filter(function(name) { return /^[\w-]+$/.test(name) && !/^pb-/.test(name); });
			if (classes.length) result.bodyClasses = classes;
		}
		if (!result.styleUrls.length && !result.inlineStyles.length) {
			result.styleUrls = (state.previewAssets.styleUrls || []).slice();
			result.inlineStyles = (state.previewAssets.inlineStyles || []).slice();
		}
		return result;
	}

	function previewBodyClasses() {
		var classes = Array.isArray(config.previewBodyClasses) ? config.previewBodyClasses : config.previewBodyClasses && typeof config.previewBodyClasses === 'object' ? Object.values(config.previewBodyClasses) : typeof config.previewBodyClasses === 'string' ? config.previewBodyClasses.split(/\s+/) : [];
		return classes.filter(function(name) { return typeof name === 'string' && /^[\w-]+$/.test(name); });
	}

	function searchLibraryItems(query, signal) {
		var endpoint = String(config.restUrl || '').replace(/\/$/, '') + '/blocks';
		var params = new window.URLSearchParams({ status: 'publish', context: 'summary', per_page: '5', search: query });
		return window.fetch(endpoint + '?' + params, {
			credentials: 'same-origin', headers: { 'X-WP-Nonce': config.restNonce || '' }, signal: signal
		}).then(function(response) {
			if (!response.ok) return [];
			return response.json().then(function(items) { return Array.isArray(items) ? items : []; });
		});
	}

	function showLibraryDialog(targetUid, initialQuery, initialItemId) {
		var existing = document.getElementById('md-pb-library-overlay');
		if (existing) {
			existing.querySelector('[data-library-close]').click();
			return;
		}

		var opener = document.activeElement;
		var anchor = targetUid ? state.sections[indexOfUid(targetUid)] : getCurrentSection();
		var anchorUid = anchor && anchor.uid;
		var starters = window.gtPbSectionStarters;
		var overlay = document.createElement('div');
		overlay.id = 'md-pb-library-overlay';
		overlay.className = 'md-pb-modal-overlay';
		overlay.innerHTML = '<div class="md-pb-modal pb-library-dialog" role="dialog" aria-modal="true" aria-labelledby="pb-library-title">' +
			'<div class="md-pb-modal-header"><div><h2 id="pb-library-title" class="md-pb-modal-title">Section library</h2>' +
			'<p class="pb-library-caption">Choose a section, preview it, then add it to your page.</p></div>' +
			modalCloseButton('Close section library', 'data-library-close') + '</div>' +
			(starters ? '<div class="gt-pbb-library-tabs" role="tablist" aria-label="Section library">' +
				'<button type="button" class="gt-pbb-library-tab" id="pb-library-saved-tab" role="tab" aria-selected="true" aria-controls="pb-library-saved">' + icon('books') + 'Saved Sections</button>' +
				'<button type="button" class="gt-pbb-library-tab" id="pb-library-starters-tab" role="tab" aria-selected="false" aria-controls="pb-library-starters" tabindex="-1">' + icon('layout') + 'Starter Sections</button></div>' : '') +
			'<div class="pb-library-panel" id="pb-library-saved"' + (starters ? ' role="tabpanel" aria-labelledby="pb-library-saved-tab"' : '') + '>' +
			'<div class="pb-library-toolbar"><label class="pb-library-search"><span class="pb-library-sr-only">Search library</span>' +
			'<input type="search" placeholder="Search sections…" autocomplete="off" data-library-search></label>' +
			'<label><span class="pb-library-sr-only">Sort library</span><select data-library-sort><option value="updated_at">Recently updated</option><option value="title">Name A–Z</option></select></label></div>' +
			'<div class="pb-library-workspace"><div class="pb-library-browser"><p class="pb-library-status" role="status" aria-live="polite" data-library-status></p>' +
			'<div class="pb-library-list" data-library-list aria-label="Library sections"></div>' +
			'<div class="pb-library-pagination" data-library-pagination hidden><button type="button" class="md-pb-button" data-library-prev>Previous</button><span data-library-page></span><button type="button" class="md-pb-button" data-library-next>Next</button></div></div>' +
			'<div class="pb-library-detail" data-library-detail aria-live="polite"></div></div></div>' +
			(starters ? '<div class="pb-library-panel" id="pb-library-starters" role="tabpanel" aria-labelledby="pb-library-starters-tab" hidden><div data-library-starters></div></div>' : '') +
			'<div class="pb-library-footer"><div class="pb-library-save"><button type="button" class="md-pb-button" data-library-save-toggle aria-expanded="false">Save this section…</button>' +
			'<form data-library-save-form hidden><label><span class="pb-library-sr-only">Section name</span><input name="title" placeholder="Section name" aria-label="Section name" required maxlength="200"></label>' +
			'<button type="submit" class="md-pb-button">Save to library</button></form><span role="status" data-library-save-status></span></div>' +
			'<p class="pb-library-caption" data-library-placement></p></div></div>';
		document.body.appendChild(overlay);
		var search = overlay.querySelector('[data-library-search]');
		var sort = overlay.querySelector('[data-library-sort]');
		var list = overlay.querySelector('[data-library-list]');
		var detail = overlay.querySelector('[data-library-detail]');
		var status = overlay.querySelector('[data-library-status]');
		var previous = overlay.querySelector('[data-library-prev]');
		var next = overlay.querySelector('[data-library-next]');
		var pageLabel = overlay.querySelector('[data-library-page]');
		var pagination = overlay.querySelector('[data-library-pagination]');
		var saveToggle = overlay.querySelector('[data-library-save-toggle]');
		var saveForm = overlay.querySelector('[data-library-save-form]');
		var saveStatus = overlay.querySelector('[data-library-save-status]');
		var active = true, page = 1, perPage = 12, listRequest = 0, detailRequest = 0, searchTimer = null, inserted = false;
		var cache = Object.create(null);
		var readHeaders = { 'X-WP-Nonce': config.restNonce || '' };
		var restRoot = String(config.restUrl || '').replace(/\/$/, '');
		overlay.querySelector('[data-library-placement]').textContent = anchor ? 'Adds after “' + getSectionDisplayName(anchor, state.selectedIndex) + '”.' : 'Adds to your page.';

		function closeLibrary() {
			active = false;
			listRequest++; detailRequest++;
			if (searchTimer) window.clearTimeout(searchTimer);
			overlay.remove();
			if (opener && opener.isConnected) opener.focus();
		}
		overlay.addEventListener('click', function(event) {
			if (event.target === overlay || event.target.closest('[data-library-close]')) closeLibrary();
		});
		overlay.addEventListener('keydown', function(event) {
			// Shortcuts outside the modal must not edit the page behind it.
			event.stopPropagation();
			if (event.key === 'Escape') { event.preventDefault(); closeLibrary(); return; }
			if (event.key !== 'Tab') return;
			var controls = Array.prototype.filter.call(overlay.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href],summary'), function(node) {
				return node.tabIndex >= 0 && !node.closest('[hidden]');
			});
			var first = controls[0], last = controls[controls.length - 1];
			if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
			else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
		});

		function requestJSON(url, options) {
			return window.fetch(url, options || { credentials: 'same-origin', headers: readHeaders }).then(function(response) {
				return response.json().then(function(payload) {
					if (response.ok === false || (payload && payload.code && !payload.id)) throw new Error(payload && payload.message || 'The library could not be loaded.');
					return { payload: payload, headers: response.headers };
				});
			});
		}
		function placeholder(message) {
			detail.innerHTML = '<div class="pb-library-empty"></div>';
			detail.firstChild.textContent = message;
		}
		/** The preview pane explains an empty result instead of asking for a choice. */
		function emptyLibrary(query) {
			detail.innerHTML = '';
			var box = document.createElement('div'); box.className = 'pb-library-empty';
			var title = document.createElement('strong');
			title.textContent = query ? 'No saved sections match “' + query + '”.' : 'No saved sections yet';
			var text = document.createElement('p');
			text.textContent = query ? 'Try another word, or clear the search.' : 'Save a code section from this page with “Save this section…” below, and it appears here for every page.';
			box.append(title, text);
			if (starters && !query) {
				var browse = document.createElement('button'); browse.type = 'button'; browse.className = 'md-pb-button';
				browse.textContent = 'Browse starter sections';
				browse.addEventListener('click', function() { var tab = overlay.querySelector('#pb-library-starters-tab'); if (tab) { tab.click(); tab.focus(); } });
				box.appendChild(browse);
			}
			detail.appendChild(box);
		}
		function messageWithRetry(container, message, retry) {
			container.innerHTML = '';
			var text = document.createElement('p'); text.className = 'pb-library-error'; text.textContent = message; container.appendChild(text);
			var button = document.createElement('button'); button.type = 'button'; button.className = 'md-pb-button'; button.textContent = 'Try again'; button.addEventListener('click', retry); container.appendChild(button);
		}
		function insertSection(section) {
			if (!active || inserted) return;
			if (useNavigator) {
				if (anchorUid && indexOfUid(anchorUid) < 0) { navigatorPanel.announce('The destination no longer exists. Choose a section and reopen the library.'); return; }
				inserted = true;
				closeLibrary();
				insertOutlineSection(section, anchorUid);
				return;
			}
			inserted = true;
			var anchorIndex = indexOfUid(anchorUid);
			var insertIndex = anchorIndex < 0 ? Math.min(state.selectedIndex + 1, state.sections.length) : anchorIndex + 1;
			pushHistory();
			state.sections.splice(insertIndex, 0, normalizeSection(section));
			state.selectedIndex = insertIndex;
			state.visualMode = false; state.showCode = true; state.showPreview = true;
			renderAll();
			queuePreviewRender(0, true);
			queueAutosave();
			closeLibrary();
		}
		if (starters) {
			var picker = overlay.querySelector('[data-library-starters]');
			var themeStyles = themePreviewStyles();
			var tabs = Array.from(overlay.querySelectorAll('[role="tab"]'));
			var panels = tabs.map(function(tab) { return overlay.querySelector('#' + tab.getAttribute('aria-controls')); });
			var saveControls = overlay.querySelector('.pb-library-save');
			var mounted = false;
			var starterOptions = {
				getSources: function() {
					var frameDoc = dom.previewFrame && dom.previewFrame.contentDocument;
					var visibleClasses = frameDoc ? Array.from(frameDoc.querySelectorAll('[class]'), function(node) {
						return node.getAttribute('class') || '';
					}).join(' ') : '';
					return state.sections.concat({ className: visibleClasses });
				},
				knownClasses: config.cssClasses,
				// Previews use the theme's stylesheets, like the canvas, so a
				// starter shows in the page's own type and colors.
				styleUrls: themeStyles.styleUrls,
				inlineStyles: themeStyles.inlineStyles,
				bodyClasses: themeStyles.bodyClasses,
				onInsert: insertSection
			};
			function selectTab(index) {
				tabs.forEach(function(tab, tabIndex) {
					var selected = index === tabIndex;
					tab.setAttribute('aria-selected', String(selected));
					tab.tabIndex = selected ? 0 : -1;
					panels[tabIndex].hidden = !selected;
				});
				saveControls.hidden = index === 1;
				if (index === 1 && !mounted) {
					starters.mount(picker, starterOptions);
					mounted = true;
				}
			}
			tabs.forEach(function(tab, index) {
				tab.addEventListener('click', function() { selectTab(index); });
				tab.addEventListener('keydown', function(event) {
					if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
					event.preventDefault();
					var nextTab = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : 1 - index;
					selectTab(nextTab);
					tabs[nextTab].focus();
				});
			});
		}
		function renderDetail(item) {
			detail.innerHTML = '<div class="pb-library-detail-heading"><h3></h3><p class="pb-library-caption" data-library-description></p></div>' +
				'<div class="pb-library-preview"><iframe sandbox="" tabindex="-1" title="Static section preview" loading="lazy" referrerpolicy="no-referrer"></iframe></div>' +
				'<p class="pb-library-caption">Preview may differ for dynamic content and theme styles.</p>' +
				'<div class="pb-library-detail-meta"></div>' +
				'<div class="pb-library-insert"><button type="button" class="md-pb-button md-pb-button-primary" data-library-copy>Insert copy</button>' +
				'<button type="button" class="md-pb-button" data-library-link>Insert linked</button></div>' +
				'<p class="pb-library-caption">Copies are yours to edit. Linked sections follow changes made in the library.</p>';
			detail.querySelector('h3').textContent = item.title || 'Untitled section';
			detail.querySelector('[data-library-description]').textContent = item.description || item.slug || '';
			detail.querySelector('iframe').srcdoc = libraryPreviewDocument(item);
			var meta = detail.querySelector('.pb-library-detail-meta');
			var uses = document.createElement('span'); uses.textContent = (Number(item.used_on) || 0) + ' page placements'; meta.appendChild(uses);
			if (item.php_exec) { var dynamic = document.createElement('span'); dynamic.textContent = 'Dynamic PHP'; meta.appendChild(dynamic); }
			if (config.libraryEditUrl && config.canManageLibrary !== false) {
				var edit = document.createElement('a'); edit.href = config.libraryEditUrl + Number(item.id); edit.target = '_blank'; edit.rel = 'noopener noreferrer'; edit.textContent = 'Open in library ↗'; meta.appendChild(edit);
			}
			if (item.position || item.conditions) {
				var rules = document.createElement('details'); rules.className = 'pb-library-rules';
				var summary = document.createElement('summary'); summary.textContent = 'Library display rules'; rules.appendChild(summary);
				var ruleText = document.createElement('p'); ruleText.textContent = [item.position ? 'Hook: ' + item.position : '', item.conditions ? 'Conditions: ' + (typeof item.conditions === 'string' ? item.conditions : JSON.stringify(item.conditions)) : ''].filter(Boolean).join(' · '); rules.appendChild(ruleText);
				detail.insertBefore(rules, detail.querySelector('.pb-library-insert'));
			}
			detail.querySelector('[data-library-link]').addEventListener('click', function() {
				insertSection({ blockId: item.id, blockSlug: item.slug || '', name: item.title || '', sourceName: item.title || '', sourceId: Number(item.id) });
			});
			detail.querySelector('[data-library-copy]').addEventListener('click', function() {
				insertSection({ localCopy: true, name: item.title || '', content: item.content || '', css: item.css || '', js: item.js || '', jsLocation: item.js_location || 'footer', output: item.output || 'inline', format: !!item.format, phpExec: !!item.php_exec });
			});
		}
		function selectItem(item) {
			var requestId = ++detailRequest;
			list.querySelectorAll('[data-library-id]').forEach(function(button) { button.setAttribute('aria-pressed', String(Number(button.dataset.libraryId) === Number(item.id))); });
			placeholder('Loading preview…');
			if (cache[item.id]) { renderDetail(cache[item.id]); return; }
			requestJSON(restRoot + '/blocks/' + encodeURIComponent(item.id)).then(function(result) {
				if (!active || requestId !== detailRequest) return;
				var full = result.payload;
				if (!full || Number(full.id) !== Number(item.id) || full.status !== 'publish') throw new Error('This section is no longer available.');
				cache[item.id] = full; renderDetail(full);
			}).catch(function(error) {
				if (!active || requestId !== detailRequest) return;
				messageWithRetry(detail, error.message || 'Could not load this section.', function() { selectItem(item); });
			});
		}
		function loadLibraryList() {
			var requestId = ++listRequest;
			detailRequest++;
			list.innerHTML = ''; list.setAttribute('aria-busy', 'true');
			status.textContent = 'Loading sections…'; previous.disabled = true; next.disabled = true; pageLabel.textContent = '';
			placeholder('Loading…');
			if (!restRoot) { status.textContent = 'The library is unavailable on this site.'; list.removeAttribute('aria-busy'); return; }
			var query = search.value.trim();
			var url = restRoot + '/blocks?status=publish&context=summary&per_page=' + perPage + '&page=' + page + '&search=' + encodeURIComponent(query) + '&orderby=' + sort.value + '&order=' + (sort.value === 'title' ? 'asc' : 'desc');
			requestJSON(url).then(function(result) {
				if (!active || requestId !== listRequest) return;
				var items = Array.isArray(result.payload) ? result.payload : result.payload && result.payload.data;
				if (!Array.isArray(items)) throw new Error('Could not load the library.');
				list.removeAttribute('aria-busy');
				var totalValue = result.headers && result.headers.get('X-WP-Total');
				var pagesValue = result.headers && result.headers.get('X-WP-TotalPages');
				var total = totalValue === null || totalValue === undefined ? null : parseInt(totalValue, 10);
				var totalPages = pagesValue === null || pagesValue === undefined ? null : parseInt(pagesValue, 10);
				status.textContent = items.length ? (Number.isFinite(total) ? total + (total === 1 ? ' section' : ' sections') : 'Choose a section') + (query ? ' matching “' + query + '”' : '') : (query ? 'No sections match “' + query + '”. Try another search.' : 'Your library is empty. Save a code section to use it again.');
				previous.disabled = page <= 1;
				next.disabled = Number.isFinite(totalPages) ? page >= totalPages : items.length < perPage;
				pageLabel.textContent = 'Page ' + page + (Number.isFinite(totalPages) && totalPages ? ' of ' + totalPages : '');
				// One page or none: there is nowhere to page to.
				pagination.hidden = !items.length || (previous.disabled && next.disabled);
				if (!items.length) emptyLibrary(query);
				items.forEach(function(item) {
					var button = document.createElement('button'); button.type = 'button'; button.className = 'pb-library-item'; button.dataset.libraryId = item.id; button.setAttribute('aria-pressed', 'false');
					var name = document.createElement('strong'); name.textContent = item.title || 'Untitled section'; button.appendChild(name);
					var description = document.createElement('span'); description.textContent = [item.has_content ? 'HTML' : '', item.has_css ? 'CSS' : '', item.has_js ? 'JS' : '', item.php_exec ? 'PHP' : ''].filter(Boolean).join(' · ') || 'Section'; button.appendChild(description);
					button.title = item.slug || item.title || 'Untitled section';
					button.addEventListener('click', function() { selectItem(item); }); list.appendChild(button);
				});
				if (items.length) {
					var requested = items.find(function(item) { return Number(item.id) === Number(initialItemId); });
					initialItemId = null;
					selectItem(requested || items[0]);
				}
			}).catch(function(error) {
				if (!active || requestId !== listRequest) return;
				list.removeAttribute('aria-busy'); status.textContent = 'Library unavailable';
				messageWithRetry(list, error.message || 'Could not load the library.', loadLibraryList);
			});
		}
		search.addEventListener('input', function() {
			if (searchTimer) window.clearTimeout(searchTimer);
			// Invalidate immediately; an old response may arrive before debounce fires.
			listRequest++; detailRequest++; page = 1;
			list.innerHTML = ''; status.textContent = 'Searching…'; previous.disabled = true; next.disabled = true;
			placeholder('Searching…');
			searchTimer = window.setTimeout(loadLibraryList, 250);
		});
		sort.addEventListener('change', function() { if (searchTimer) window.clearTimeout(searchTimer); page = 1; loadLibraryList(); });
		previous.addEventListener('click', function() { if (page > 1) { page--; loadLibraryList(); } });
		next.addEventListener('click', function() { page++; loadLibraryList(); });
		var canSave = config.canManageLibrary !== false && anchor && !isForeign(anchor) && !anchor.blockId && !anchor.visualData && !anchor.nativeContent && !!(anchor.content || anchor.css || anchor.js);
		saveToggle.hidden = config.canManageLibrary === false;
		saveToggle.disabled = !canSave;
		saveToggle.title = canSave ? 'Save this section for reuse on other pages' : 'Select an editable code section to save it to the library';
		saveToggle.addEventListener('click', function() { saveForm.hidden = !saveForm.hidden; saveToggle.setAttribute('aria-expanded', String(!saveForm.hidden)); if (!saveForm.hidden) { saveForm.elements.title.value = anchor.name || ''; saveForm.elements.title.focus(); } });
		saveForm.addEventListener('submit', function(event) {
			event.preventDefault();
			var title = saveForm.elements.title.value.trim();
			var button = saveForm.querySelector('button');
			if (!canSave || !title || button.disabled) return;
			button.disabled = true; saveStatus.textContent = 'Saving…';
			requestJSON(restRoot + '/blocks', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': config.restNonce || '' }, body: JSON.stringify({ title: title, status: 'publish', content: anchor.content || '', css: anchor.css || '', js: anchor.js || '', js_location: anchor.jsLocation || 'footer', output: anchor.output || 'inline', format: !!anchor.format, php_exec: !!anchor.phpExec }) }).then(function(result) {
				if (!active) return;
				if (!result.payload || !result.payload.id) throw new Error('Could not save to the library.');
				saveStatus.textContent = 'Saved “' + title + '”.'; saveForm.hidden = true; saveToggle.setAttribute('aria-expanded', 'false'); saveToggle.focus();
				search.value = ''; sort.value = 'updated_at'; page = 1; loadLibraryList();
			}).catch(function(error) { if (active) saveStatus.textContent = error.message || 'Could not save to the library.'; }).then(function() { if (active) button.disabled = false; });
		});
		if (typeof initialQuery === 'string') search.value = initialQuery;
		loadLibraryList();
		search.focus();
	}

	// -------------------------------------------------------------------------
	// -------------------------------------------------------------------------
	// Page Settings
	// -------------------------------------------------------------------------

	/**
	 * Everything about the page itself, in one dialog.
	 *
	 * Title, slug, template, import and export used to be four separate
	 * controls spread across the top bar and the section panel. They are all
	 * page-level rather than section-level, so they live together here and the
	 * top bar keeps one button.
	 *
	 * Title, slug and template are staged in state and travel with the next
	 * Save; import and export act immediately, as they always did.
	 */
	function showPageSettingsDialog() {
		var existing = document.getElementById('md-pb-settings-overlay');
		if (existing) {
			existing.remove();
			return;
		}

		var overlay = document.createElement('div');
		overlay.id = 'md-pb-settings-overlay';
		overlay.className = 'md-pb-modal-overlay';

		var templates = Array.isArray(config.availableTemplates) ? config.availableTemplates : [];
		var templateOptions = templates.map(function(tpl) {
			return '<option value="' + escapeAttribute(tpl.slug) + '"' +
				(tpl.slug === state.pageTemplate ? ' selected' : '') + '>' +
				escapeHtml(tpl.label) + '</option>';
		}).join('');
		var missingTemplate = state.pageTemplate && !templates.some(function(tpl) { return tpl.slug === state.pageTemplate; });
		if (missingTemplate) templateOptions = '<option value="' + escapeAttribute(state.pageTemplate) + '" selected>Current template unavailable (' + escapeHtml(state.pageTemplate) + ')</option>' + templateOptions;

		overlay.innerHTML =
			'<div class="md-pb-modal" role="dialog" aria-modal="true" aria-labelledby="md-pb-settings-title">' +
				'<div class="md-pb-modal-header">' +
					'<h2 class="md-pb-modal-title" id="md-pb-settings-title">Page settings</h2>' +
					modalCloseButton('Close page settings', 'data-role="settings-close"') +
				'</div>' +
				'<div class="md-pb-modal-body">' +
					'<div class="md-pb-field">' +
						'<label class="md-pb-field-label" for="md-pb-setting-title">Title</label>' +
						'<input type="text" id="md-pb-setting-title" class="md-pb-field-input" data-role="setting-title" value="' + escapeAttribute(state.pageTitle) + '">' +
					'</div>' +
					'<div class="md-pb-field">' +
						'<label class="md-pb-field-label" for="md-pb-setting-slug">Slug</label>' +
						'<input type="text" id="md-pb-setting-slug" class="md-pb-field-input" data-role="setting-slug" value="' + escapeAttribute(state.pageSlug) + '" spellcheck="false">' +
						'<p class="md-pb-field-help md-pb-field-help--url" data-role="setting-permalink"></p>' +
					'</div>' +
					'<div class="md-pb-field">' +
						'<label class="md-pb-field-label" for="md-pb-setting-template">Template</label>' +
						(templates.length
							? '<select id="md-pb-setting-template" class="md-pb-field-input" data-role="setting-template">' + templateOptions + '</select>'
							: '<p class="md-pb-field-help">This theme offers no page templates.</p>') +
						(missingTemplate ? '<p class="md-pb-field-help" role="status">The current template is unavailable with this theme. Choose an available template before saving.</p>' : '') +
					'</div>' +
					'<div class="md-pb-field">' +
						'<span class="md-pb-field-label">Sections</span>' +
						'<p class="md-pb-field-help" data-role="setting-summary">' + sectionSummary() + '</p>' +
						'<div class="md-pb-field-actions">' +
							'<button type="button" class="md-pb-button" data-role="setting-export" ' +
								'title="Download every section on this page as JSON">Export</button>' +
							'<button type="button" class="md-pb-button" data-role="setting-import-append" ' +
								'title="Add the sections in a JSON file after the ones already here">Import &amp; add</button>' +
							'<button type="button" class="md-pb-button" data-role="setting-import-replace" ' +
								'title="Replace every section on this page with the ones in a JSON file">Import &amp; replace</button>' +
						'</div>' +
						// Import used to be one button behind a confirm() whose
						// Cancel meant "replace everything" — the destructive
						// choice on the dismissive button. Now each is its own.
						'<p class="md-pb-field-status" data-role="setting-status" hidden></p>' +
					'</div>' +
				'</div>' +
				'<div class="md-pb-modal-footer">' +
					'<p class="md-pb-modal-note">Title, slug and template apply when you Save.</p>' +
					'<button type="button" class="md-pb-button md-pb-button-primary" data-role="settings-done">Done</button>' +
				'</div>' +
			'</div>';

		document.body.appendChild(overlay);

		var titleInput    = overlay.querySelector('[data-role="setting-title"]');
		var slugInput     = overlay.querySelector('[data-role="setting-slug"]');
		var templateInput = overlay.querySelector('[data-role="setting-template"]');
		var permalinkNote = overlay.querySelector('[data-role="setting-permalink"]');
		var statusNote    = overlay.querySelector('[data-role="setting-status"]');
		var summaryNote   = overlay.querySelector('[data-role="setting-summary"]');

		function say(message, isError) {
			if (!statusNote) {
				return;
			}
			statusNote.textContent = message;
			statusNote.hidden = false;
			statusNote.classList.toggle('is-error', !!isError);

			// Keep the count honest after an import changed it.
			if (summaryNote) {
				summaryNote.textContent = sectionSummary();
			}
		}

		function renderPermalink() {
			if (!permalinkNote) {
				return;
			}
			var base = config.permalinkBase || '';
			var slug = slugify(slugInput ? slugInput.value : state.pageSlug);
			permalinkNote.textContent = base ? base + (slug || '…') : '';
		}

		function commit() {
			if (titleInput) {
				state.pageTitle = titleInput.value.trim();
			}
			if (slugInput) {
				// Sanitising here matches what WordPress will store, so the
				// field stops showing a slug the site would never accept.
				state.pageSlug = slugify(slugInput.value);
			}
			if (templateInput) {
				state.pageTemplate = templateInput.value;
			}
		}

		function closeDialog() {
			var before = JSON.stringify([state.pageTitle,state.pageSlug,state.pageTemplate]);
			var oldTemplate=state.pageTemplate;
			commit();
			overlay.remove();
			document.removeEventListener('keydown', escHandler);
			if (before !== JSON.stringify([state.pageTitle,state.pageSlug,state.pageTemplate])) queueAutosave();
			if (oldTemplate !== state.pageTemplate) queuePreviewRender(0,true);
		}

		function escHandler(event) {
			if ('Escape' === event.key) {
				event.preventDefault();
				closeDialog();
			}
		}

		if (slugInput) {
			slugInput.addEventListener('input', renderPermalink);
			slugInput.addEventListener('blur', function() {
				slugInput.value = slugify(slugInput.value);
				renderPermalink();
			});
		}

		overlay.addEventListener('click', function(event) {
			var target = event.target instanceof HTMLElement ? event.target : null;
			if (!target) {
				return;
			}

			if (target === overlay || target.closest('[data-role="settings-close"], [data-role="settings-done"]')) {
				closeDialog();
				return;
			}

			if (target.closest('[data-role="setting-export"]')) {
				var count = exportSections();
				say('Exported ' + count + ' section' + (1 === count ? '' : 's') + '.', false);
				return;
			}

			if (target.closest('[data-role="setting-import-append"]')) {
				importSections('append', say);
				return;
			}

			if (target.closest('[data-role="setting-import-replace"]')) {
				importSections('replace', say);
			}
		});

		document.addEventListener('keydown', escHandler);
		renderPermalink();

		if (titleInput) {
			titleInput.focus();
			titleInput.select();
		}
	}

	/** Describe code, WordPress blocks, and reusable links without implying they are all locked. */
	function sectionSummary() {
		var total = state.sections.length;
		var locked = state.sections.filter(isForeign).length;
		var linked = state.sections.filter(isLinked).length;
		var parts = [ total + ' section' + (1 === total ? '' : 's') + ' on this page' ];

		if (locked) {
			parts.push(locked + ' WordPress block section' + (1 === locked ? '' : 's'));
		}
		if (linked) {
			parts.push(linked + ' linked to the library');
		}

		return parts.join(', ') + '.';
	}

	/**
	 * The client-side half of WordPress' sanitize_title().
	 *
	 * Not a reimplementation of it — the server sanitises again on save and
	 * sends back what it stored. This only keeps the field from showing a
	 * slug that could never survive the round trip.
	 */
	function slugify(value) {
		return String(value || '')
			.toLowerCase()
			.replace(/[\s_]+/g, '-')
			.replace(/[^a-z0-9\-]/g, '')
			.replace(/-+/g, '-')
			.replace(/^-|-$/g, '');
	}

	// Export / Import
	// -------------------------------------------------------------------------

	function exportSections() {
		var sections = getApplyPayloadSections();
		var data = JSON.stringify({
			version: '1.0',
			exported: new Date().toISOString(),
			postId: config.postId || 0,
			slug: state.pageSlug || '',
			title: state.pageTitle || '',
			sections: sections
		}, null, 2);

		var blob = new Blob([data], { type: 'application/json' });
		var url = URL.createObjectURL(blob);
		var a = document.createElement('a');
		a.href = url;
		// Named after the page rather than its numeric id, so a folder of
		// these is readable.
		a.download = 'page-blocks-' + (state.pageSlug || config.postId || 'export') + '.json';
		a.click();
		URL.revokeObjectURL(url);

		return sections.length;
	}

	/**
	 * Read a sections JSON file and merge it into the page.
	 *
	 * @param {string}   mode   'append' or 'replace'.
	 * @param {Function} report Called with a human-readable outcome.
	 */
	function importSections(mode, report) {
		var say = typeof report === 'function' ? report : function() {};
		var input = document.createElement('input');
		input.type = 'file';
		input.accept = '.json,application/json';

		input.addEventListener('change', function() {
			var file = input.files && input.files[0];
			if (!file) {
				return;
			}

			var reader = new FileReader();
			reader.onload = function(e) {
				var data;
				try {
					data = JSON.parse(e.target.result);
				} catch (err) {
					say('That file is not valid JSON.', true);
					return;
				}

				if (!data || !Array.isArray(data.sections) || !data.sections.length) {
					say('No sections found in that file.', true);
					return;
				}

				var imported = data.sections.map(normalizeSection);

				if ('replace' === mode) {
					// Replacing drops whatever is on the page, including
					// blocks the builder cannot rebuild. The server counts
					// those, so the save has to declare them or it is refused.
					var droppedForeign = state.sections.filter(isForeign).length;
					var keptForeign = imported.filter(isForeign).length;

					if (!window.confirm(
						'Replace all ' + state.sections.length + ' section(s) on this page with ' +
						imported.length + ' from the file?' +
						(droppedForeign > keptForeign
							? '\n\n' + (droppedForeign - keptForeign) + ' block(s) the builder cannot rebuild ' +
							  'will be removed from the page.'
							: '')
					)) {
						return;
					}

					pushHistory();
					state.removedForeign += Math.max(0, droppedForeign - keptForeign);
					state.sections = imported;
					state.selectedIndex = 0;
				} else {
					pushHistory();
					imported.forEach(function(section) {
						state.sections.push(section);
					});
				}

				ensureAllSectionRootIds();
				renderAll();
				queueAutosave();
				say(
					('replace' === mode ? 'Replaced with ' : 'Added ') + imported.length +
					' section' + (1 === imported.length ? '' : 's') + '. Save to keep it.',
					false
				);
			};

			reader.readAsText(file);
		});

		input.click();
	}


	// -------------------------------------------------------------------------
	// Initialize
	// -------------------------------------------------------------------------

	function initialize() {
		setupLayout();
		if (useNavigator) setupSectionsNavigator();
		if (window.gtPbCanvasEditor) {
			canvasEditor = window.gtPbCanvasEditor.mount({
				container: dom.canvasInspector, canvas: dom.canvasWrap, config: config, navigator: useNavigator,
				clipboardWrite:clipboardWrite, clipboardRead:clipboardRead, copySection:copySection, pasteSection:pasteSection, openLibrary:showLibraryDialog,
				getFrame: function() { return dom.previewFrame; }, getSections: function() { return state.sections; }, isEnabled: function() { return state.visualMode; },
				selectSection: function(uid) { selectSectionFromPreview(indexOfUid(uid), true); },
				sectionName: function(uid) { return getSectionDisplayName(state.sections[indexOfUid(uid)], indexOfUid(uid)); },
				openSectionPicker: openSectionPicker,
				searchLibraryItems: config.libraryEnabled && config.restUrl ? searchLibraryItems : null,
				addCodeSection: function(uid) { insertOutlineSection({ name: 'Blank code section' }, uid); },
				isEmpty: isEmptyOutline,
				getPreviewViewport: function() { return state.previewViewport; },
				onElementSelected: function() { if (navigatorPanel) navigatorPanel.reveal(); },
				onChange: function(uid, patch, checkpoint) {
					applySectionPatch(uid, patch, checkpoint);
				},
				onGridChange: setGridOverlay,
				addSection: function(serialized, afterUid, label) {
					if (useNavigator) return insertOutlineSection({
						kind: 'foreign', blockName: 'core/group', label: label || 'Group',
						authorLabel: label || '', typeLabel: 'Group', serialized: serialized
					}, afterUid);
					state.visualMode=true;state.showCode=false;state.showPreview=true;
					pushHistory(); var added = normalizeSection({ kind:'foreign',blockName:'core/group',label:label || 'Visual section',serialized:serialized,rendered:'' });
					var index=afterUid ? indexOfUid(afterUid) : state.selectedIndex; if (index < 0) index=state.selectedIndex;
					var only=state.sections[0],placeholder=state.sections.length===1 && !(config.initialSections || []).length && only && !isForeign(only) && !only.blockId && !only.blockSlug && !only.phpExec && !only.format && !only.visualData && !only.name && !only.collapsed && [only.content,only.css,only.js].every(function(value) { return !String(value || '').trim(); });
					if(placeholder) { state.sections[0]=added;state.selectedIndex=0; }else { state.sections.splice(index + 1,0,added);state.selectedIndex=index + 1; }
					renderAll(); queueAutosave(); return added.uid;
				},
				deleteSection: function(uid) { var index=indexOfUid(uid); if (index>=0) deleteSection(index); },
				undo: undoDocument, redo: redoDocument, save: activateApply, canUndo: function() { return history.undo.length > 0; }, canRedo: function() { return history.redo.length > 0; },
				setPreviewViewport: function(viewport) { state.previewViewport = viewport; applyPreviewViewport(); },
				getSelectedUid: function() { return (state.sections[state.selectedIndex] || {}).uid; }
			});
		if (window.gtPbBuilderVisual && dom.canvasInspector && dom.canvasInspector.parentNode) {
			var visualHost = document.createElement('div');
			visualHost.className = 'pbv-builder-host';
			dom.canvasInspector.parentNode.insertBefore(visualHost, dom.canvasInspector.nextSibling);
			builderVisual = window.gtPbBuilderVisual.mount({
				container: visualHost,
				getSections: function() { return state.sections; },
				getFrame: function() { return dom.previewFrame; },
				// No canvas-editor clear here: its clear message would end the
				// inline text edit a double-click is about to start. The bridge
				// hides its own box for code-section selections instead.
				selectSection: function(uid) {
					var index = indexOfUid(uid);
					if (index !== state.selectedIndex) selectSectionFromPreview(index, true);
				},
				legacyInspector: dom.canvasInspector,
				isEnabled: function() { return state.visualMode && state.previewLayout !== 'interactive'; },
				onChange: function(uid, patch, checkpoint) {
					// The element panels own this selection now; a stale canvas
					// selection would keep drawing its box on the old element.
					var canvasSelection = canvasEditor && canvasEditor.getSelection && canvasEditor.getSelection();
					if (canvasSelection && canvasSelection.sectionUid === uid && canvasSelection.sourcePath) canvasEditor.clearSelection();
					// Element edits can restructure the section: debounce a full
					// render. CSS alone is swapped into the open frame.
					applySectionPatch(uid, patch, checkpoint, true);
				},
				getEditor: function(tab) { var editor = state.editors[tab]; return editor && editor.codemirror ? editor.codemirror : null; },
				showCode: function(tab) {
					if (!state.showCode) { state.showCode = true; renderAll(); }
					if (useNavigator && (tab === 'css' || tab === 'js')) setRightPaneMode(tab);
				}
			});
		}
		}
		if (useNavigator) setupCompactToolbar();
		collectPreviewAssets();
		setupEvents();
		setupCodeEditors();

		var initial = Array.isArray(config.initialSections) ? config.initialSections : [];
		var draft = getAutosaveDraft();
		hydrateSections(initial);
		savedDocument = currentDocumentFingerprint();
		serverBaseline = { contentHash: config.contentHash, metadataHash: config.metadataHash };

		// A draft that matches the saved page is not unsaved work: it was left
		// behind by an unload, a save in another tab, or edits undone. Offering
		// it again on every load is what kept the conflict warning coming back.
		if (draft && draftMatchesSaved(draft)) {
			clearAutosaveDraft();
			draft = null;
		}
		var draftIsOlder = !!draft && typeof draft.contentHash === 'string' && (draft.contentHash !== config.contentHash || !!(config.metadataHash && draft.metadataHash && draft.metadataHash !== config.metadataHash));

		if (draft && window.confirm(draftIsOlder
			? 'An unsaved draft was recovered, but this page has been saved since the draft started. Restore the draft anyway?\n\nChoose Cancel to discard the draft and open the saved page.'
			: 'An unsaved draft was recovered. Restore it?\n\nChoose Cancel to discard this draft and open the saved page.')) {
			draftMissingBaseline = typeof draft.contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(draft.contentHash);
			if (config.metadataHash && (typeof draft.metadataHash !== 'string' || !/^[a-f0-9]{64}$/.test(draft.metadataHash))) draftMissingBaseline = true;
			draftConflict = !draftMissingBaseline && (draft.contentHash !== config.contentHash || !!(config.metadataHash && draft.metadataHash !== config.metadataHash));
			if (!draftMissingBaseline) {
				config.contentHash = draft.contentHash;
				if (config.metadataHash) config.metadataHash = draft.metadataHash;
			}
			['pageTitle','pageSlug','pageTemplate'].forEach(function(field) { if (typeof draft[field] === 'string') state[field] = draft[field]; });
			state.removedForeign = Number.isInteger(draft.removedForeign) && draft.removedForeign >= 0 ? draft.removedForeign : 0;
			hydrateSections(draft.sections);
			queueAutosave();
			if (dom.saveStatus && !draftRecoveryMessage()) dom.saveStatus.textContent = documentDirty ? 'Recovered draft · unsaved changes' : 'All changes saved';
			renderDraftNotice();
		} else {
			if (draft) {
				clearAutosaveDraft();
			}
			if (dom.saveStatus) dom.saveStatus.textContent = 'All changes saved';
		}

		// The content-only frame retains its existing message handshake.
		window.addEventListener('message', function(event) {
			if (dom.previewFrame && event.source === dom.previewFrame.contentWindow) handlePreviewMessage(event.data);
		});

		// Warn before leaving with unsaved changes
		window.addEventListener('beforeunload', function(e) {
			if (documentDirty) {
				// Persist the latest edits even if the debounce has not fired.
				saveAutosaveDraft();
				e.preventDefault();
				e.returnValue = '';
			}
		});
	}

	// WordPress may print the code-editor lint libraries later in the footer.
	// Wait until all dependencies and theme/plugin footer output are present.
	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', initialize, { once: true });
	} else {
		initialize();
	}
})();
