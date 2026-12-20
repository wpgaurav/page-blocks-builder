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
		var dock = useSelect( function ( select ) {
			return select( STORE ).getDock();
		}, [] );
		var Dock = window.gtPbVisualDock && window.gtPbVisualDock.Dock;
		var visual = useDispatch( STORE );
		var node = path ? T.findByPath( tree, path ) : null;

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
			setLabelPos( { top: Math.max( 0, a.top - b.top ), left: Math.max( 0, a.left - b.left ) } );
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
			var observer = new view.ResizeObserver( function () { placeLabel(); } );
			observer.observe( wrap );
			return function () { observer.disconnect(); };
		} );

		// Leaving the block clears its element selection.
		useEffect( function () {
			if ( ! props.isSelected && path ) {
				visual.clearElement( clientId );
			}
		}, [ props.isSelected ] );

		// A selection whose element disappeared (undo, code edit) is dropped.
		useEffect( function () {
			if ( path && ! node ) {
				visual.clearElement( clientId );
			}
		}, [ tree ] );

		function select( n ) {
			if ( ! n ) {
				return;
			}
			visual.selectElement( clientId, n.path, n.tag );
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
				if ( nextPath === undefined ) return;
				if ( nextPath ) {
					visual.selectElement( clientId, nextPath, null );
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

		// Inline text editing.
		function startEdit( n, dom, event ) {
			if ( editingRef.current || ! T.canEditText( n ) ) {
				return;
			}
			editingRef.current = { node: n, dom: dom, original: dom.innerHTML };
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
			dom.addEventListener( 'keydown', onEditKey );
			dom.addEventListener( 'blur', commit );
		}

		function endEdit() {
			var ed = editingRef.current;
			editingRef.current = null;
			if ( ! ed ) {
				return null;
			}
			ed.dom.removeEventListener( 'keydown', onEditKey );
			ed.dom.removeEventListener( 'blur', commit );
			ed.dom.removeAttribute( 'contenteditable' );
			ed.dom.removeAttribute( 'data-pbv-editing' );
			return ed;
		}

		function onEditKey( event ) {
			// Gutenberg's own shortcuts must not act on canvas text.
			event.stopPropagation();
			if ( event.key === 'Escape' ) {
				event.preventDefault();
				var ed = endEdit();
				if ( ed ) {
					ed.dom.innerHTML = ed.original;
				}
			} else if ( event.key === 'Enter' && ! event.shiftKey ) {
				event.preventDefault();
				event.currentTarget.blur();
			}
		}

		function commit() {
			var ed = endEdit();
			if ( ! ed ) {
				return;
			}
			var n = ed.node;
			var doc = ed.dom.ownerDocument;
			var applied;
			if ( ! T.hasElementChildren( n ) ) {
				var before = normalizedInner( doc, n.tag, html.slice( n.openEnd, n.closeStart ) );
				var probe = doc.createElement( n.tag );
				probe.innerHTML = before;
				var text = ed.dom.textContent;
				if ( text === probe.textContent ) {
					return;
				}
				applied = run( 'setText', n, text.trim() === '' ? '' : text.replace( /^\s+|\s+$/g, '' ) );
			} else {
				var inner = cleanInnerHtml( ed.dom );
				if ( inner === normalizedInner( doc, n.tag, html.slice( n.openEnd, n.closeStart ) ) ) {
					return;
				}
				applied = run( 'setInnerHtml', n, inner );
			}
			if ( ! applied && hostRef.current ) {
				hostRef.current.innerHTML = annotated;
				markSelection();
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
							def.render( ctx )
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
