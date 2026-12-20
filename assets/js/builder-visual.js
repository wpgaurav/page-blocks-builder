/**
 * Visual mode for code sections in the frontend builder: click any element
 * in the preview to select it, then use the same Layers, Element and Styles
 * panels as the block editor. Every change patches the section's HTML or CSS.
 *
 * @since 4.4.0
 */
( function ( wp ) {
	'use strict';

	var T = window.gtPbSourceTree;
	var api = window.pbb;
	var VC = window.gtPbVisualContext;
	if ( ! wp || ! wp.element || ! T || ! api || ! VC ) {
		return;
	}

	var el = wp.element.createElement;
	var Fragment = wp.element.Fragment;
	var __ = wp.i18n.__;
	var sprintf = wp.i18n.sprintf;
	var _n = wp.i18n._n;
	var PanelBody = wp.components.PanelBody;
	var Button = wp.components.Button;
	var TD = 'page-blocks-builder';
	var FRAME_STYLE = '[data-pbv-selected]{outline:2px solid #3858e9!important;outline-offset:-2px}[data-pbv-hover]:not([data-pbv-selected]){outline:1px dashed #3858e9;outline-offset:-1px}';

	function icon( name ) {
		return el( 'span', { className: 'gt-pb-ui-icon pbv-icon', 'data-icon': name, 'aria-hidden': true } );
	}

	function editable( section ) {
		var content = String( ( section && section.content ) || '' );
		return !! section && section.kind !== 'foreign' && ! section.blockId && ! section.blockSlug && ! section.phpExec && ! section.format &&
			! section.nativeContent && ! ( section.visualData && Object.keys( section.visualData ).length ) && !! content.trim() && content.indexOf( '<?' ) === -1;
	}

	/**
	 * @param {Object}   o
	 * @param {Element}  o.container   Where the panels render.
	 * @param {Function} o.getSections () => sections.
	 * @param {Function} o.getFrame    () => preview iframe.
	 * @param {Function} o.selectSection ( uid ) => void.
	 * @param {Function} o.onChange    ( uid, patch, checkpoint ) => void.
	 * @param {Function} o.getEditor   ( 'html' | 'css' ) => CodeMirror or null.
	 * @param {Function} o.showCode    ( tab ) => void.
	 * @param {Function} o.isEnabled   () => boolean.
	 */
	function mount( o ) {
		var selection = null; // { uid, path }
		var noticeText = '';
		var root = null;
		var frameWindow = null;
		var marks = [];

		function section( uid ) {
			var list = o.getSections() || [];
			for ( var i = 0; i < list.length; i++ ) {
				if ( list[ i ].uid === uid ) return list[ i ];
			}
			return null;
		}

		function frameDoc() {
			try {
				var frame = o.getFrame();
				return frame && ( frame.contentDocument || frame.contentWindow.document );
			} catch ( e ) {
				return null;
			}
		}

		// The preview element for a source path: root elements carry
		// data-pb-section and data-pb-root-index; children follow by index.
		function domForPath( uid, path ) {
			var doc = frameDoc();
			if ( ! doc || ! path || ! path.length ) return null;
			var node = doc.querySelector( '[data-pb-section="' + uid + '"][data-pb-root-index="' + path[ 0 ] + '"]' );
			for ( var i = 1; node && i < path.length; i++ ) {
				node = node.children[ path[ i ] ];
			}
			return node || null;
		}

		function pathFor( element ) {
			var path = [];
			var node = element;
			while ( node && ! ( node.hasAttribute && node.hasAttribute( 'data-pb-root-index' ) ) ) {
				if ( ! node.parentElement ) return null;
				path.unshift( Array.prototype.indexOf.call( node.parentElement.children, node ) );
				node = node.parentElement;
			}
			if ( ! node ) return null;
			path.unshift( Number( node.getAttribute( 'data-pb-root-index' ) ) );
			return { uid: node.getAttribute( 'data-pb-section' ), path: path };
		}

		// Shared classes used anywhere in the editable sections, previewed
		// in the iframe the way the server prints them.
		function sharedStyles() {
			var doc = frameDoc();
			var Shared = window.gtPbShared;
			if ( ! doc || ! Shared ) return;
			var css = ( o.getSections() || [] ).map( function ( s ) { return editable( s ) ? Shared.cssFor( s.content ) : ''; } ).join( '' );
			var node = doc.getElementById( 'pbv-shared-css' );
			if ( ! node ) {
				node = doc.createElement( 'style' );
				node.id = 'pbv-shared-css';
			}
			// Last in the document, as on the frontend where shared classes
			// print after section CSS.
			var parent = doc.body || doc.documentElement;
			if ( node.parentNode !== parent || node !== parent.lastElementChild ) parent.appendChild( node );
			if ( node.textContent !== css ) node.textContent = css;
		}

		function mark() {
			var doc = frameDoc();
			if ( ! doc ) return;
			Array.prototype.forEach.call( doc.querySelectorAll( '[data-pbv-selected]' ), function ( n ) { n.removeAttribute( 'data-pbv-selected' ); } );
			var dom = selection && domForPath( selection.uid, selection.path );
			if ( dom ) dom.setAttribute( 'data-pbv-selected', '' );
		}

		function highlightCode( s, node, rules ) {
			marks.forEach( function ( m ) { m.clear(); } );
			marks = [];
			var html = o.getEditor && o.getEditor( 'html' );
			var css = o.getEditor && o.getEditor( 'css' );
			if ( html && node && html.getValue() === String( s.content || '' ) ) {
				var end = node.closeEnd !== null ? node.closeEnd : node.openEnd;
				marks.push( html.markText( html.posFromIndex( node.openStart ), html.posFromIndex( end ), { className: 'pbv-cm-element' } ) );
				marks.push( html.markText( html.posFromIndex( node.openStart ), html.posFromIndex( node.openEnd ), { className: 'pbv-cm-open' } ) );
				html.scrollIntoView( html.posFromIndex( node.openStart ), 60 );
			}
			if ( css && rules && css.getValue() === String( s.css || '' ) ) {
				rules.forEach( function ( rule, i ) {
					marks.push( css.markText( css.posFromIndex( rule.offset ), css.posFromIndex( rule.end ), { className: 'pbv-cm-rule' } ) );
					if ( i === 0 ) css.scrollIntoView( css.posFromIndex( rule.offset ), 60 );
				} );
			}
		}

		function select( uid, path ) {
			selection = uid && path ? { uid: uid, path: path.slice() } : null;
			noticeText = '';
			render();
			mark();
		}

		function render() {
			var Panels = window.gtPbVisualPanels;
			var s = selection && section( selection.uid );
			var content = null;
			if ( s && editable( s ) && Panels && ( ! o.isEnabled || o.isEnabled() ) ) {
				content = el( BuilderPanels, { section: s, path: selection.path, key: s.uid } );
			}
			o.container.hidden = ! content;
			// The older canvas inspector covers native sections; for code
			// sections these panels replace it.
			if ( o.container.parentNode ) o.container.parentNode.classList.toggle( 'has-pbv-element', !! content );
			if ( root && root.render ) {
				root.render( content || el( Fragment ) );
			} else if ( wp.element.render ) {
				wp.element.render( content || el( Fragment ), o.container );
			}
		}

		function BuilderPanels( props ) {
			var s = props.section;
			var html = String( s.content || '' );
			var css = String( s.css || '' );
			var tree = T.parse( html );
			var sheet = T.parseCss( css );
			var node = T.findByPath( tree, props.path );
			var Panels = window.gtPbVisualPanels;
			var Inserter = window.gtPbVisualInsert && window.gtPbVisualInsert.Inserter;

			var editor = VC.create( {
				key: s.uid,
				attributes: s,
				html: html,
				css: css,
				tree: tree,
				sheet: sheet,
				domFor: function ( n ) { return domForPath( s.uid, n.path ); },
				select: function ( n ) { if ( n ) select( s.uid, n.path ); },
				notice: function ( text ) { noticeText = text; },
				commit: function ( update, nextPath ) {
					o.onChange( s.uid, update, true );
					if ( nextPath !== undefined ) {
						selection = nextPath ? { uid: s.uid, path: nextPath.slice() } : null;
					}
					render();
				},
				editCode: function ( offset, tab ) {
					if ( o.showCode ) o.showCode( tab );
					window.setTimeout( function () {
						var cm = o.getEditor && o.getEditor( tab );
						if ( cm ) {
							var pos = cm.posFromIndex( offset || 0 );
							cm.focus();
							cm.setCursor( pos );
							cm.scrollIntoView( pos, 60 );
						}
					}, 120 );
				}
			} );

			if ( ! node ) {
				return el( 'p', { className: 'pbv-empty' }, __( 'This element changed. Select it again on the page.', TD ) );
			}

			var ctx = editor.context( node );
			ctx.notify = function ( text ) { noticeText = text; render(); };
			wp.element.useEffect( function () { highlightCode( s, node, ctx.rules ); mark(); } );

			var chain = [];
			for ( var a = node; a && a.type === 'element'; a = a.parent ) chain.unshift( a );
			var siblings = T.elementChildren( node.parent );
			var index = siblings.indexOf( node );
			var closed = !! T.outerRange( node );

			function action( iconName, label, onClick, disabled ) {
				return el( Button, { icon: icon( iconName ), label: label, showTooltip: true, size: 'compact', disabled: !! disabled, onClick: onClick } );
			}

			return el( 'div', { className: 'pbv-builder' },
				el( 'nav', { className: 'pbv-bar pbv-bar--static', 'aria-label': __( 'Element path', TD ) },
					chain.map( function ( n, i ) {
						return el( Fragment, { key: n.id },
							i > 0 && el( 'span', { className: 'pbv-sep', 'aria-hidden': true }, '›' ),
							el( 'button', {
								type: 'button',
								className: 'pbv-crumb' + ( n === node ? ' is-current' : '' ),
								onClick: function () { select( s.uid, n.path ); }
							}, VC.labelFor( n ) )
						);
					} )
				),
				el( 'div', { className: 'pbv-builder-actions', role: 'toolbar', 'aria-label': __( 'Element actions', TD ) },
					action( 'corner-left-up', __( 'Select parent element', TD ), function () { select( s.uid, node.parent.path ); }, node.parent.type !== 'element' ),
					action( 'arrow-up', __( 'Move element up', TD ), function () { ctx.move( -1 ); }, index < 1 || ! closed ),
					action( 'arrow-down', __( 'Move element down', TD ), function () { ctx.move( 1 ); }, index >= siblings.length - 1 || ! closed ),
					action( 'copy', __( 'Duplicate element', TD ), function () { ctx.duplicate(); }, ! closed ),
					action( 'trash', __( 'Remove element', TD ), function () { ctx.remove(); }, ! closed ),
					node.tag === 'img' && action( 'photo', __( 'Replace image', TD ), function () { ctx.replaceImage(); } ),
					action( 'code', __( 'Show this element\'s code', TD ), function () { ctx.editCode(); } ),
					Inserter && el( Inserter, {
						tree: tree,
						node: node,
						css: css,
						onInsert: function ( markup, where, extraCss ) { return editor.insertMarkup( node, markup, where, extraCss ); }
					} ),
					api.getElementActions( ctx ).map( function ( def ) {
						return el( Button, { key: def.name, icon: def.icon || 'admin-generic', label: def.label, showTooltip: true, size: 'compact', onClick: function () { def.onClick( ctx ); } } );
					} )
				),
				noticeText && el( 'div', { className: 'pbv-notice pbv-notice--static', role: 'status' }, noticeText ),
				el( PanelBody, { title: __( 'Layers', TD ), initialOpen: true, className: 'pbv-panel pbv-panel--layers' },
					el( Panels.Layers, {
						tree: tree,
						node: node,
						labelFor: VC.labelFor,
						onSelect: function ( n ) { select( s.uid, n.path ); },
						onRelocate: function ( moving, target, position ) {
							var r = T.relocate( tree, moving, target, position );
							if ( r ) r.operation = 'relocate';
							editor.apply( r, __( 'That element can\'t move there.', TD ) );
						}
					} )
				),
				el( PanelBody, { title: sprintf( __( 'Element: %s', TD ), ctx.label ), initialOpen: true, className: 'pbv-panel' },
					el( Panels.ElementPanel, { key: node.id, ctx: ctx, node: node, tree: tree } ),
					el( 'h3', { className: 'pbv-sub' }, __( 'CSS rules for this element', TD ) ),
					ctx.rules.length
						? el( 'ul', { className: 'pbv-rules' }, ctx.rules.map( function ( rule, i ) {
							return el( 'li', { key: i },
								el( 'button', { type: 'button', className: 'pbv-rule', onClick: function () { ctx.editCode( rule.offset, 'css' ); } },
									el( 'code', null, rule.selector ),
									rule.context.length > 0 && el( 'span', { className: 'pbv-rule-context' }, rule.context.join( ' ' ) ),
									el( 'span', { className: 'pbv-rule-count' }, sprintf( _n( '%d declaration', '%d declarations', rule.declarations.length, TD ), rule.declarations.length ) )
								)
							);
						} ) )
						: el( 'p', { className: 'pbv-empty' }, __( 'No rules in this section\'s CSS match this element. Theme styles may still apply.', TD ) ),
					api.getControls( ctx ).map( function ( def ) {
						return el( 'div', { key: def.name, className: 'pbv-control' }, def.label && el( 'h3', { className: 'pbv-sub' }, def.label ), def.render( ctx ) );
					} )
				),
				el( PanelBody, { title: __( 'Styles', TD ), initialOpen: true, className: 'pbv-panel pbv-panel--styles' },
					el( Panels.StylesPanel, { ctx: ctx, node: node, tree: tree, sheet: sheet, notify: ctx.notify } )
				)
			);
		}

		/** Called each time the preview document is (re)built. */
		function attach( win ) {
			frameWindow = win;
			var doc = win && win.document;
			if ( ! doc || doc.__pbvAttached ) {
				mark();
				return;
			}
			doc.__pbvAttached = true;
			sharedStyles();
			render();
			var style = doc.createElement( 'style' );
			style.textContent = FRAME_STYLE;
			( doc.head || doc.documentElement ).appendChild( style );

			function target( event ) {
				var node = event.target && event.target.nodeType === 3 ? event.target.parentElement : event.target;
				if ( ! node || ! node.closest || ! node.closest( '[data-pb-section]' ) || node.closest( '.pb-canvas-tools' ) ) return null;
				var hit = pathFor( node );
				if ( ! hit || ! editable( section( hit.uid ) ) ) return null;
				return { node: node, uid: hit.uid, path: hit.path };
			}

			// Capture phase: the canvas bridge handles clicks for inline text
			// editing and may stop them from bubbling.
			doc.addEventListener( 'click', function ( event ) {
				if ( o.isEnabled && ! o.isEnabled() ) return;
				var hit = target( event );
				if ( ! hit ) return;
				var s = section( hit.uid );
				var node = T.findByPath( T.parse( s.content ), hit.path );
				if ( ! node || node.tag !== hit.node.localName ) {
					// The preview DOM differs from the source here (for
					// example a browser-added <tbody>). Select the section.
					return;
				}
				o.selectSection( hit.uid );
				select( hit.uid, hit.path );
				api.doAction( 'pbb.element.selected', Object.assign( { host: 'builder' }, { clientId: hit.uid, element: VC.nodeInfo( node ) } ) );
			}, true );
			doc.addEventListener( 'mouseover', function ( event ) {
				var hit = target( event );
				Array.prototype.forEach.call( doc.querySelectorAll( '[data-pbv-hover]' ), function ( n ) { if ( ! hit || n !== hit.node ) n.removeAttribute( 'data-pbv-hover' ); } );
				if ( hit && ( ! o.isEnabled || o.isEnabled() ) ) hit.node.setAttribute( 'data-pbv-hover', '' );
			} );
			mark();
		}

		if ( wp.element.createRoot ) {
			root = wp.element.createRoot( o.container );
		}
		if ( window.gtPbShared ) {
			window.gtPbShared.subscribe( function () { sharedStyles(); render(); } );
			window.gtPbShared.load();
		}
		o.container.classList.add( 'pbv-builder-host' );
		o.container.hidden = true;

		return {
			attach: attach,
			refresh: function () { sharedStyles(); render(); mark(); },
			clear: function () { select( null ); },
			selection: function () { return selection; },
			isEditable: function ( uid ) { return editable( section( uid ) ); }
		};
	}

	window.gtPbBuilderVisual = { mount: mount };
} )( window.wp );
