/**
 * Visual canvas: a Page Block's HTML rendered as real DOM on the block
 * editor canvas, with element selection, a breadcrumb, an element toolbar,
 * an Element inspector panel and inline text editing.
 *
 * The section's HTML, CSS and JS attributes stay the only source. Every
 * action here is a source patch from gtPbSourceTree; nothing is serialized
 * back from the canvas DOM except the inner HTML of the element being typed in.
 *
 * @since 4.4.0
 */
( function ( wp ) {
	'use strict';

	var T = window.gtPbSourceTree;
	var api = window.pbb;
	if ( ! wp || ! T || ! api ) {
		return;
	}

	var el = wp.element.createElement;
	var Fragment = wp.element.Fragment;
	var useMemo = wp.element.useMemo;
	var useRef = wp.element.useRef;
	var useState = wp.element.useState;
	var useEffect = wp.element.useEffect;
	var useLayoutEffect = wp.element.useLayoutEffect;
	var __ = wp.i18n.__;
	var sprintf = wp.i18n.sprintf;
	var BlockControls = wp.blockEditor.BlockControls;
	var InspectorControls = wp.blockEditor.InspectorControls;
	var ToolbarGroup = wp.components.ToolbarGroup;
	var ToolbarButton = wp.components.ToolbarButton;
	var PanelBody = wp.components.PanelBody;
	var useSelect = wp.data.useSelect;
	var useDispatch = wp.data.useDispatch;
	var STORE = api.store;
	var VC = window.gtPbVisualContext;
	var nodeInfo = VC.nodeInfo;
	var labelFor = VC.labelFor;
	var pickImage = VC.pickImage;

	/** A bundled Tabler icon (assets/icons/tabler), masked in currentColor. */
	function icon( name ) {
		return el( 'span', { className: 'gt-pb-ui-icon pbv-icon', 'data-icon': name, 'aria-hidden': true } );
	}

	/** Whether a section's code can be edited element by element. */
	function isEligible( attributes ) {
		var a = attributes || {};
		var content = String( a.content || '' );
		var eligible = !! content.trim() &&
			! ( parseInt( a.blockId, 10 ) > 0 ) && ! a.blockSlug &&
			! ( a.visualData && Object.keys( a.visualData ).length ) &&
			! a.phpExec && ! a.format && ! a.nativeContent &&
			content.indexOf( '<?' ) === -1;
		/**
		 * Filters whether a section opens in the visual canvas.
		 *
		 * @param {boolean} eligible   Default decision.
		 * @param {Object}  attributes Block attributes.
		 */
		return !! api.applyFilters( 'pbb.visual.isEligible', eligible, a );
	}

	function ancestors( node ) {
		var chain = [];
		for ( var n = node; n && n.type === 'element'; n = n.parent ) {
			chain.unshift( n );
		}
		return chain;
	}

	// The DOM the user typed into, back to clean markup: our markers and
	// contenteditable state removed.
	function cleanInnerHtml( dom ) {
		var clone = dom.cloneNode( true );
		var all = [ clone ].concat( Array.prototype.slice.call( clone.querySelectorAll( '*' ) ) );
		all.forEach( function ( node ) {
			Array.prototype.slice.call( node.attributes ).forEach( function ( attr ) {
				if ( /^data-pbv/.test( attr.name ) || attr.name === 'contenteditable' ) {
					node.removeAttribute( attr.name );
				}
			} );
		} );
		return clone.innerHTML;
	}

	function normalizedInner( doc, tag, inner ) {
		var probe = doc.createElement( tag );
		probe.innerHTML = inner;
		return probe.innerHTML;
	}

	function Canvas( props ) {
		var attributes = props.attributes;
		var clientId = props.clientId;
		var html = String( attributes.content || '' );
		var css = String( attributes.css || '' );
		var tree = useMemo( function () { return T.parse( html ); }, [ html ] );
		var annotated = useMemo( function () { return T.annotate( tree ); }, [ tree ] );
		var sheet = useMemo( function () { return T.parseCss( css ); }, [ css ] );
		var Shared = window.gtPbShared;
		if ( Shared ) Shared.useShared();
		var sharedCss = Shared ? Shared.cssFor( html ) : '';
		var wrapRef = useRef( null );
		var hostRef = useRef( null );
		var editingRef = useRef( null );
		var labelState = useState( null );
		var labelPos = labelState[ 0 ];
		var setLabelPos = labelState[ 1 ];
		var noticeState = useState( '' );
		var notice = noticeState[ 0 ];
		var setNotice = noticeState[ 1 ];

		var path = useSelect( function ( select ) {
			return select( STORE ).getSelectedPath( clientId );
		}, [ clientId ] );
		var selectedFingerprint = useSelect( function ( select ) {
			var sel = select( STORE ).getSelection();
			return sel.clientId === clientId ? sel.fingerprint : null;
		}, [ clientId ] );
		var dock = useSelect( function ( select ) {
			return select( STORE ).getDock();
		}, [] );
		var Dock = window.gtPbVisualDock && window.gtPbVisualDock.Dock;
		var visual = useDispatch( STORE );
		var node = path ? T.findByPath( tree, path ) : null;
		// The latest render's values, for listeners created earlier (inline
		// editing, resize observer).
		var latest = useRef( {} );

		function domFor( n ) {
			return n && hostRef.current ? hostRef.current.querySelector( '[data-pbv="' + n.id + '"]' ) : null;
		}

		function placeLabel() {
			var dom = domFor( node );
			var wrap = wrapRef.current;
			if ( ! dom || ! wrap ) {
				setLabelPos( null );
				return;
			}
			var a = dom.getBoundingClientRect();
			var b = wrap.getBoundingClientRect();
			var top = Math.round( Math.max( 0, a.top - b.top ) );
			var left = Math.round( Math.max( 0, a.left - b.left ) );
			setLabelPos( function ( prev ) {
				return prev && prev.top === top && prev.left === left ? prev : { top: top, left: left };
			} );
		}

		function markSelection() {
			var host = hostRef.current;
			if ( ! host ) {
				return;
			}
			Array.prototype.forEach.call( host.querySelectorAll( '[data-pbv-selected]' ), function ( n ) {
				n.removeAttribute( 'data-pbv-selected' );
			} );
			var dom = props.isSelected ? domFor( node ) : null;
			if ( dom ) {
				dom.setAttribute( 'data-pbv-selected', '' );
			}
			placeLabel();
		}

		// Render the annotated HTML. Never while the user is typing in it.
		useLayoutEffect( function () {
			if ( editingRef.current || ! hostRef.current ) {
				return;
			}
			hostRef.current.innerHTML = annotated;
			markAlignment();
			markSelection();
		}, [ annotated ] );

		useLayoutEffect( markAlignment, [ attributes.align ] );

		// Mirror the frontend: the align class goes on the outermost element.
		function markAlignment() {
			var host = hostRef.current;
			var first = host && Array.prototype.filter.call( host.children, function ( c ) { return ! /^(STYLE|SCRIPT|LINK|META|NOSCRIPT|TEMPLATE)$/.test( c.tagName ); } )[ 0 ];
			if ( ! first ) {
				return;
			}
			first.classList.remove( 'alignwide', 'alignfull' );
			if ( attributes.align === 'wide' || attributes.align === 'full' ) {
				first.classList.add( 'align' + attributes.align );
			}
		}

		useLayoutEffect( markSelection, [ node && node.id, props.isSelected ] );

		useEffect( function () {
			var wrap = wrapRef.current;
			if ( ! wrap || typeof ResizeObserver === 'undefined' ) {
				return;
			}
			var view = wrap.ownerDocument.defaultView || window;
			// One observer for the component's life; it calls the latest
			// placeLabel through the ref.
			var observer = new view.ResizeObserver( function () { if ( latest.current.placeLabel ) latest.current.placeLabel(); } );
			observer.observe( wrap );
			return function () { observer.disconnect(); };
		}, [] );

		// Leaving the block clears its element selection.
		useEffect( function () {
			if ( ! props.isSelected && path ) {
				visual.clearElement( clientId );
			}
		}, [ props.isSelected ] );

		// A selection whose element disappeared, or whose path now points at a
		// different element (undo, code edits), is dropped.
		useEffect( function () {
			if ( path && ( ! node || ( selectedFingerprint && VC.fingerprint( node ) !== selectedFingerprint ) ) ) {
				visual.clearElement( clientId );
			}
		}, [ tree ] );

		function select( n ) {
			if ( ! n ) {
				return;
			}
			var same = path && path.join( '.' ) === n.path.join( '.' );
			visual.selectElement( clientId, n.path, n.tag, VC.fingerprint( n ) );
			if ( same ) {
				return;
			}
			/**
			 * Fires when an element is selected on the canvas.
			 *
			 * @param {Object} ctx Element context (see docs/hooks.md).
			 */
			api.doAction( 'pbb.element.selected', context( n ) );
		}

		var editor = VC.create( {
			key: clientId,
			attributes: attributes,
			html: html,
			css: css,
			tree: tree,
			sheet: sheet,
			domFor: domFor,
			select: select,
			notice: setNotice,
			commit: function ( update, nextPath ) {
				props.setAttributes( update );
				if ( nextPath === undefined ) {
					// CSS-only edits keep the selection; refresh its fingerprint
					// when the HTML changed.
					return;
				}
				if ( nextPath ) {
					var d = VC.describe( typeof update.content === 'string' ? update.content : html, nextPath );
					visual.selectElement( clientId, nextPath, d.tag, d.fingerprint );
				} else {
					visual.clearElement( clientId );
				}
			},
			editCode: function ( at, tab ) {
				if ( Dock ) {
					visual.setDock( true, { tab: tab, offset: at } );
				} else if ( props.onEditCode ) {
					props.onEditCode( at, tab );
				}
			}
		} );
		var apply = editor.apply;
		var run = editor.run;
		var context = editor.context;

		function insertMarkup( markup, where, extraCss ) {
			return editor.insertMarkup( node, markup, where, extraCss );
		}

		// Inline text editing. Listeners live on the editing record so they
		// can be removed from a later render, and the commit reads the latest
		// source through `latest` instead of the render that started editing.
		function startEdit( n, dom, event ) {
			if ( editingRef.current || ! T.canEditText( n ) ) {
				return;
			}
			if ( VC.hasScript( n ) ) {
				setNotice( __( 'This text contains a link or element with script attributes. Edit it in the code view so they are kept.', 'page-blocks-builder' ) );
				return;
			}
			var ed = { path: n.path.slice(), tag: n.tag, dom: dom, original: dom.innerHTML };
			ed.onKey = function ( e ) { onEditKey( e, ed ); };
			ed.onBlur = function () { commitEdit( ed ); };
			ed.onPaste = function ( e ) { onEditPaste( e, ed ); };
			editingRef.current = ed;
			dom.setAttribute( 'contenteditable', 'true' );
			dom.setAttribute( 'data-pbv-editing', '' );
			dom.focus();
			var doc = dom.ownerDocument;
			if ( event && doc.caretRangeFromPoint ) {
				var range = doc.caretRangeFromPoint( event.clientX, event.clientY );
				if ( range ) {
					var sel = doc.getSelection();
					sel.removeAllRanges();
					sel.addRange( range );
				}
			}
			dom.addEventListener( 'keydown', ed.onKey );
			dom.addEventListener( 'blur', ed.onBlur );
			dom.addEventListener( 'paste', ed.onPaste );
		}

		function endEdit( ed ) {
			if ( ! ed || editingRef.current !== ed ) {
				return null;
			}
			editingRef.current = null;
			ed.dom.removeEventListener( 'keydown', ed.onKey );
			ed.dom.removeEventListener( 'blur', ed.onBlur );
			ed.dom.removeEventListener( 'paste', ed.onPaste );
			ed.dom.removeAttribute( 'contenteditable' );
			ed.dom.removeAttribute( 'data-pbv-editing' );
			return ed;
		}

		function onEditKey( event, ed ) {
			// Gutenberg's own shortcuts must not act on canvas text.
			event.stopPropagation();
			// Keys that finish an IME composition belong to the IME.
			if ( event.isComposing || event.keyCode === 229 ) {
				return;
			}
			if ( event.key === 'Escape' ) {
				event.preventDefault();
				if ( endEdit( ed ) ) {
					ed.dom.innerHTML = ed.original;
				}
			} else if ( event.key === 'Enter' && ! event.shiftKey ) {
				event.preventDefault();
				ed.dom.blur();
			} else if ( event.key === 'Enter' && event.shiftKey && /^(h[1-6]|a|button|summary|label|option)$/.test( ed.tag ) ) {
				// No line breaks inside headings, links and buttons.
				event.preventDefault();
			}
		}

		// Paste as plain text: rich HTML from other apps would land in the
		// source with its spans and inline styles.
		function onEditPaste( event, ed ) {
			var data = event.clipboardData;
			if ( ! data ) return;
			event.preventDefault();
			var text = data.getData( 'text/plain' );
			var doc = ed.dom.ownerDocument;
			if ( ! doc.execCommand || ! doc.execCommand( 'insertText', false, text ) ) {
				var sel = doc.getSelection();
				if ( sel && sel.rangeCount ) {
					var range = sel.getRangeAt( 0 );
					range.deleteContents();
					range.insertNode( doc.createTextNode( text ) );
					range.collapse( false );
				}
			}
		}

		function commitEdit( ed ) {
			if ( ! endEdit( ed ) ) {
				return;
			}
			var now = latest.current;
			var n = T.findByPath( now.tree, ed.path );
			var doc = ed.dom.ownerDocument;
			if ( ! n || n.tag !== ed.tag ) {
				// The source changed under the edit (code panel, undo).
				setNotice( __( 'The code changed while you were typing, so this text edit was not saved.', 'page-blocks-builder' ) );
				if ( hostRef.current ) hostRef.current.innerHTML = now.annotated;
				return;
			}
			var applied;
			var sourceInner = now.html.slice( n.openEnd, n.closeStart );
			// The text path only when the element has no child elements in the
			// source and none were typed (Shift+Enter adds a <br>).
			if ( ! T.hasElementChildren( n ) && ! ed.dom.querySelector( '*' ) ) {
				var probe = doc.createElement( n.tag );
				probe.innerHTML = normalizedInner( doc, n.tag, sourceInner );
				var text = ed.dom.textContent.replace( /\u00a0/g, ' ' );
				if ( text === probe.textContent.replace( /\u00a0/g, ' ' ) ) {
					return;
				}
				applied = now.run( 'setText', n, text.trim() === '' ? '' : text.replace( /^\s+|\s+$/g, '' ) );
			} else {
				var inner = cleanInnerHtml( ed.dom );
				if ( inner === normalizedInner( doc, n.tag, sourceInner ) ) {
					return;
				}
				applied = now.run( 'setInnerHtml', n, inner );
			}
			if ( ! applied && hostRef.current ) {
				hostRef.current.innerHTML = now.annotated;
				now.markSelection();
			}
		}

		// Keyboard on the canvas while an element is selected: keys must not
		// reach Gutenberg, where Backspace deletes the whole Page Block.
		function onCanvasKeyDown( event ) {
			if ( editingRef.current || ! node || event.target !== hostRef.current ) {
				return;
			}
			var key = event.key;
			var handled = true;
			var siblings = T.elementChildren( node.parent );
			var index = siblings.indexOf( node );
			if ( key === 'Backspace' || key === 'Delete' ) {
				if ( T.outerRange( node ) ) context( node ).remove();
			} else if ( key === 'Escape' ) {
				if ( node.parent.type === 'element' ) select( node.parent );
				else visual.clearElement( clientId );
			} else if ( key === 'ArrowUp' && event.altKey ) {
				context( node ).move( -1 );
			} else if ( key === 'ArrowDown' && event.altKey ) {
				context( node ).move( 1 );
			} else if ( key === 'ArrowUp' || key === 'ArrowLeft' ) {
				if ( key === 'ArrowLeft' && node.parent.type === 'element' ) select( node.parent );
				else if ( index > 0 ) select( siblings[ index - 1 ] );
			} else if ( key === 'ArrowDown' || key === 'ArrowRight' ) {
				var kids = T.elementChildren( node );
				if ( key === 'ArrowRight' && kids.length ) select( kids[ 0 ] );
				else if ( index < siblings.length - 1 ) select( siblings[ index + 1 ] );
			} else if ( key === 'Enter' ) {
				var dom = domFor( node );
				if ( node.tag === 'img' ) context( node ).replaceImage();
				else if ( dom ) startEdit( node, dom, null );
			} else {
				handled = false;
			}
			if ( handled ) {
				event.preventDefault();
				event.stopPropagation();
			} else if ( key === 'Enter' || key === 'Backspace' || key === 'Delete' ) {
				event.stopPropagation();
			}
		}

		function targetNode( event ) {
			var host = hostRef.current;
			var dom = event.target && event.target.closest ? event.target.closest( '[data-pbv]' ) : null;
			if ( ! dom || ! host || ! host.contains( dom ) ) {
				return null;
			}
			var n = tree.nodes[ parseInt( dom.getAttribute( 'data-pbv' ), 10 ) ];
			return n ? { node: n, dom: dom } : null;
		}

		// Select on mousedown: the target is exact before anything re-renders.
		function onMouseDown( event ) {
			var ed = editingRef.current;
			if ( event.button !== 0 || ( ed && ed.dom.contains( event.target ) ) ) {
				return;
			}
			var hit = targetNode( event );
			if ( hit ) {
				select( hit.node );
				// Keyboard focus moves to the canvas so its keys don't reach
				// Gutenberg (where Backspace deletes the block).
				var host = hostRef.current;
				window.setTimeout( function () {
					if ( host && ! editingRef.current && host.ownerDocument.activeElement !== host ) host.focus( { preventScroll: true } );
				}, 0 );
			}
		}

		function onClick( event ) {
			var ed = editingRef.current;
			if ( ed && ed.dom.contains( event.target ) ) {
				return;
			}
			// Links, buttons and labels must not navigate or toggle while editing.
			if ( targetNode( event ) ) {
				event.preventDefault();
			}
		}

		function onDoubleClick( event ) {
			var hit = targetNode( event );
			if ( ! hit ) {
				return;
			}
			event.preventDefault();
			select( hit.node );
			if ( hit.node.tag === 'img' && ! hit.node.php ) {
				context( hit.node ).replaceImage();
				return;
			}
			startEdit( hit.node, hit.dom, event );
		}

		function onMouseOver( event ) {
			var host = hostRef.current;
			if ( ! host ) {
				return;
			}
			var hit = targetNode( event );
			Array.prototype.forEach.call( host.querySelectorAll( '[data-pbv-hover]' ), function ( n ) {
				if ( ! hit || n !== hit.dom ) {
					n.removeAttribute( 'data-pbv-hover' );
				}
			} );
			if ( hit ) {
				hit.dom.setAttribute( 'data-pbv-hover', '' );
			}
		}

		function onMouseLeave() {
			var host = hostRef.current;
			if ( host ) {
				Array.prototype.forEach.call( host.querySelectorAll( '[data-pbv-hover]' ), function ( n ) {
					n.removeAttribute( 'data-pbv-hover' );
				} );
			}
		}

		latest.current = { placeLabel: placeLabel, markSelection: markSelection, html: html, tree: tree, annotated: annotated, run: run };

		var ctx = node ? context( node ) : null;
		var selectedHere = props.isSelected && node;

		function breadcrumb() {
			if ( ! props.isSelected ) {
				return null;
			}
			if ( ! node ) {
				return el( 'div', { className: 'pbv-bar' },
					el( 'span', { className: 'pbv-hint' }, __( 'Click an element to select it. Double-click text to edit it.', 'page-blocks-builder' ) )
				);
			}
			var chain = ancestors( node );
			return el( 'nav', { className: 'pbv-bar', 'aria-label': __( 'Element path', 'page-blocks-builder' ) },
				chain.map( function ( n, i ) {
					return el( Fragment, { key: n.id },
						i > 0 && el( 'span', { className: 'pbv-sep', 'aria-hidden': true }, '›' ),
						el( 'button', {
							type: 'button',
							className: 'pbv-crumb' + ( n === node ? ' is-current' : '' ),
							'aria-current': n === node ? 'true' : undefined,
							onClick: function () { select( n ); }
						}, labelFor( n ) )
					);
				} )
			);
		}

		function dockButton() {
			return Dock && el( ToolbarButton, {
				icon: icon( 'layout-bottombar' ),
				label: dock.open ? __( 'Hide the code panel', 'page-blocks-builder' ) : __( 'Show the code panel', 'page-blocks-builder' ),
				isPressed: dock.open,
				onClick: function () { visual.setDock( ! dock.open ); }
			} );
		}

		function toolbar() {
			if ( ! props.isSelected ) {
				return null;
			}
			var Inserter = window.gtPbVisualInsert && window.gtPbVisualInsert.Inserter;
			var inserter = Inserter && el( Inserter, { tree: tree, node: node, css: css, onInsert: insertMarkup } );
			if ( ! node ) {
				return el( BlockControls, { group: 'other' },
					el( ToolbarGroup, { label: __( 'Section', 'page-blocks-builder' ) }, dockButton(), inserter )
				);
			}
			var siblings = T.elementChildren( node.parent );
			var index = siblings.indexOf( node );
			var closed = !! T.outerRange( node );
			var Toolbar = api.slots.PbbElementToolbar;
			return el( BlockControls, { group: 'other' },
				el( ToolbarGroup, { label: __( 'Element', 'page-blocks-builder' ) },
					dockButton(),
					inserter,
					el( ToolbarButton, {
						icon: icon( 'corner-left-up' ),
						label: __( 'Select parent element', 'page-blocks-builder' ),
						disabled: node.parent.type !== 'element',
						onClick: function () { select( node.parent ); }
					} ),
					el( ToolbarButton, {
						icon: icon( 'arrow-up' ),
						label: __( 'Move element up', 'page-blocks-builder' ),
						disabled: index < 1 || ! closed,
						onClick: function () { ctx.move( -1 ); }
					} ),
					el( ToolbarButton, {
						icon: icon( 'arrow-down' ),
						label: __( 'Move element down', 'page-blocks-builder' ),
						disabled: index === -1 || index >= siblings.length - 1 || ! closed,
						onClick: function () { ctx.move( 1 ); }
					} ),
					el( ToolbarButton, {
						icon: icon( 'cursor-text' ),
						label: __( 'Edit text', 'page-blocks-builder' ),
						disabled: ! T.canEditText( node ),
						onClick: function () { var dom = domFor( node ); if ( dom ) { startEdit( node, dom, null ); } }
					} ),
					el( ToolbarButton, {
						icon: icon( 'copy' ),
						label: __( 'Duplicate element', 'page-blocks-builder' ),
						disabled: ! closed,
						onClick: function () { ctx.duplicate(); }
					} ),
					el( ToolbarButton, {
						icon: icon( 'trash' ),
						label: __( 'Remove element', 'page-blocks-builder' ),
						disabled: ! closed,
						onClick: function () { ctx.remove(); }
					} ),
					el( ToolbarButton, {
						icon: icon( 'code' ),
						label: __( 'Edit this element\'s code', 'page-blocks-builder' ),
						onClick: function () { ctx.editCode(); }
					} ),
					api.getElementActions( ctx ).map( function ( def ) {
						return el( ToolbarButton, {
							key: def.name,
							icon: def.icon || 'admin-generic',
							label: def.label,
							onClick: function () { def.onClick( ctx ); }
						} );
					} ),
					Toolbar && el( Toolbar.Slot, { fillProps: ctx } )
				)
			);
		}

		function inspector() {
			if ( ! props.isSelected ) {
				return null;
			}
			var Panels = window.gtPbVisualPanels;
			var Panel = api.slots.PbbElementPanel;
			function notify( message ) {
				var notices = wp.data.dispatch( 'core/notices' );
				if ( notices ) notices.createInfoNotice( message, { type: 'snackbar' } );
			}
			return el( InspectorControls, null,
				Panels && el( PanelBody, { title: __( 'Layers', 'page-blocks-builder' ), initialOpen: true, className: 'pbv-panel pbv-panel--layers' },
					el( Panels.Layers, {
						tree: tree,
						node: node,
						labelFor: labelFor,
						onSelect: select,
						onMove: function ( n, direction ) { context( n ).move( direction ); },
						onRelocate: function ( moving, target, position ) {
							var r = T.relocate( tree, moving, target, position );
							if ( r ) r.operation = 'relocate';
							apply( r, __( 'That element can\'t move there.', 'page-blocks-builder' ) );
						}
					} )
				),
				selectedHere && el( PanelBody, { title: sprintf( __( 'Element: %s', 'page-blocks-builder' ), ctx.label ), initialOpen: true, className: 'pbv-panel' },
					Panels && el( Panels.ElementPanel, { key: node.id, ctx: ctx, node: node, tree: tree } ),
					el( 'h3', { className: 'pbv-sub' }, __( 'CSS rules for this element', 'page-blocks-builder' ) ),
					ctx.rules.length
						? el( 'ul', { className: 'pbv-rules' }, ctx.rules.map( function ( rule, i ) {
							return el( 'li', { key: i },
								el( 'button', {
									type: 'button',
									className: 'pbv-rule',
									title: __( 'Open this rule in the CSS code', 'page-blocks-builder' ),
									onClick: function () { ctx.editCode( rule.offset, 'css' ); }
								},
									el( 'code', null, rule.selector ),
									rule.context.length > 0 && el( 'span', { className: 'pbv-rule-context' }, rule.context.join( ' ' ) ),
									el( 'span', { className: 'pbv-rule-count' }, sprintf( wp.i18n._n( '%d declaration', '%d declarations', rule.declarations.length, 'page-blocks-builder' ), rule.declarations.length ) )
								)
							);
						} ) )
						: el( 'p', { className: 'pbv-empty' }, __( 'No rules in this section\'s CSS match this element. Theme styles may still apply.', 'page-blocks-builder' ) ),
					api.getControls( ctx ).map( function ( def ) {
						return el( 'div', { key: def.name, className: 'pbv-control' },
							def.label && el( 'h3', { className: 'pbv-sub' }, def.label ),
							el( VC.ControlHost, { def: def, ctx: ctx } )
						);
					} ),
					Panel && el( Panel.Slot, { fillProps: ctx } )
				),
				selectedHere && Panels && el( PanelBody, { title: __( 'Styles', 'page-blocks-builder' ), initialOpen: true, className: 'pbv-panel pbv-panel--styles' },
					el( Panels.StylesPanel, { ctx: ctx, node: node, tree: tree, sheet: sheet, notify: notify } )
				)
			);
		}

		return el( Fragment, null,
			toolbar(),
			inspector(),
			el( 'div', { className: 'pbv' + ( props.isSelected ? ' is-block-selected' : '' ), ref: wrapRef },
				breadcrumb(),
				notice && el( 'div', { className: 'pbv-notice', role: 'status' }, notice,
					el( 'button', { type: 'button', className: 'pbv-notice-dismiss', onClick: function () { setNotice( '' ); }, 'aria-label': __( 'Dismiss', 'page-blocks-builder' ) }, '×' )
				),
				css && el( 'style', null, css ),
				// The frontend prints shared classes after section CSS.
				sharedCss && el( 'style', { 'data-pbv-shared': '' }, sharedCss ),
				el( 'div', {
					className: 'pbv-canvas',
					ref: hostRef,
					tabIndex: props.isSelected ? 0 : -1,
					role: 'application',
					'aria-label': node ? sprintf( __( 'Section canvas. Selected: %s. Arrow keys move the selection, Alt+arrows move the element, Enter edits, Delete removes.', 'page-blocks-builder' ), labelFor( node ) ) : __( 'Section canvas', 'page-blocks-builder' ),
					onKeyDown: onCanvasKeyDown,
					onMouseDown: onMouseDown,
					onClick: onClick,
					onDoubleClick: onDoubleClick,
					onMouseOver: onMouseOver,
					onMouseLeave: onMouseLeave,
					onSubmit: function ( event ) { event.preventDefault(); }
				} ),
				Dock && props.isSelected && dock.open && el( Dock, {
					attributes: attributes,
					setAttributes: props.setAttributes,
					node: node,
					label: node ? labelFor( node ) : '',
					rules: ctx ? ctx.rules : [],
					focus: dock.focus,
					onSelectPath: function ( nextPath, tag ) { visual.selectElement( clientId, nextPath, tag ); },
					onClose: function () { visual.setDock( false ); }
				} ),
				selectedHere && labelPos && el( 'span', {
					className: 'pbv-label',
					style: { top: labelPos.top + 'px', left: labelPos.left + 'px' },
					'aria-hidden': true
				}, ctx.label )
			)
		);
	}

	window.gtPbVisual = { Canvas: Canvas, isEligible: isEligible, icon: icon, pickImage: pickImage };
} )( window.wp );
