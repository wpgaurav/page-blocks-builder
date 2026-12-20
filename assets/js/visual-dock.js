/**
 * Visual mode code panel: the selected section's HTML, CSS and JS in
 * CodeMirror, docked under the editor canvas in the admin document.
 *
 * The selected element's source range and its matching CSS rules are
 * highlighted. Moving the cursor in the HTML selects the element under it.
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
	var useEffect = wp.element.useEffect;
	var useRef = wp.element.useRef;
	var useState = wp.element.useState;
	var createPortal = wp.element.createPortal;
	var __ = wp.i18n.__;
	var TD = 'page-blocks-builder';
	var PANES = [
		{ key: 'html', attr: 'content', label: 'HTML' },
		{ key: 'css', attr: 'css', label: 'CSS' },
		{ key: 'js', attr: 'js', label: 'JS' }
	];

	function icon( name ) {
		return el( 'span', { className: 'gt-pb-ui-icon pbv-icon', 'data-icon': name, 'aria-hidden': true } );
	}

	// The last "show code" request already handled, so remounting the panel
	// (selecting a block again) doesn't steal focus.
	var consumedFocus = 0;
	// Flush functions of mounted panels: write pending typing now.
	var flushers = [];

	function flushAll() {
		flushers.slice().forEach( function ( fn ) { fn(); } );
	}

	function host() {
		var node = document.getElementById( 'pbv-dock-host' );
		if ( node ) {
			return node;
		}
		var parent = document.querySelector( '.interface-interface-skeleton__content' );
		node = document.createElement( 'div' );
		node.id = 'pbv-dock-host';
		node.className = parent ? 'pbv-dock-host' : 'pbv-dock-host is-fixed';
		( parent || document.body ).appendChild( node );
		return node;
	}

	function storedHeight() {
		try {
			return Math.max( 160, parseInt( window.localStorage.getItem( 'gtPbDockHeight' ), 10 ) || 300 );
		} catch ( e ) {
			return 300;
		}
	}

	function Dock( props ) {
		var attributes = props.attributes;
		var heightState = useState( storedHeight );
		var height = heightState[ 0 ];
		var setHeight = heightState[ 1 ];
		var areas = useRef( {} );
		var editors = useRef( {} );
		var pending = useRef( {} );
		var timers = useRef( {} );
		var marks = useRef( [] );
		var latest = useRef( props );
		var fromCursor = useRef( false );
		var lastCursorPath = useRef( '' );
		latest.current = props;

		function flushPane( key ) {
			if ( ! pending.current[ key ] ) return;
			clearTimeout( timers.current[ key ] );
			pending.current[ key ] = false;
			var pane = PANES.filter( function ( p ) { return p.key === key; } )[ 0 ];
			var cm = editors.current[ key ];
			var area = areas.current[ key ];
			var update = {};
			update[ pane.attr ] = cm ? cm.getValue() : ( area ? area.value : '' );
			latest.current.setAttributes( update );
		}

		useEffect( function () {
			var fn = function () { PANES.forEach( function ( p ) { flushPane( p.key ); } ); };
			flushers.push( fn );
			return function () {
				var at = flushers.indexOf( fn );
				if ( at !== -1 ) flushers.splice( at, 1 );
			};
		}, [] );

		// Create the three editors once.
		useEffect( function () {
			var settings = ( window.mdPageBlockEditor && window.mdPageBlockEditor.codeEditorSettings ) || {};
			PANES.forEach( function ( pane ) {
				var area = areas.current[ pane.key ];
				if ( ! area ) return;
				var cm = null;
				if ( wp.codeEditor && settings[ pane.key ] ) {
					var instance = wp.codeEditor.initialize( area, settings[ pane.key ] );
					cm = instance && instance.codemirror;
				}
				if ( ! cm ) {
					area.addEventListener( 'input', function () {
						pending.current[ pane.key ] = true;
						clearTimeout( timers.current[ pane.key ] );
						timers.current[ pane.key ] = setTimeout( function () {
							pending.current[ pane.key ] = false;
							var update = {};
							update[ pane.attr ] = area.value;
							latest.current.setAttributes( update );
						}, 300 );
					} );
					area.addEventListener( 'keydown', function ( event ) { if ( event.key !== 'Escape' ) event.stopPropagation(); } );
					return;
				}
				cm.setSize( null, '100%' );
				// Leaving the code (for example to click the canvas) writes it
				// at once, before a visual edit can be based on older code.
				cm.on( 'blur', function () { flushPane( pane.key ); } );
				cm.on( 'change', function ( editor, change ) {
					if ( change.origin === 'setValue' ) return;
					pending.current[ pane.key ] = true;
					clearTimeout( timers.current[ pane.key ] );
					timers.current[ pane.key ] = setTimeout( function () {
						pending.current[ pane.key ] = false;
						var update = {};
						update[ pane.attr ] = editor.getValue();
						latest.current.setAttributes( update );
					}, 300 );
				} );
				if ( pane.key === 'html' ) {
					cm.on( 'cursorActivity', function ( editor ) {
						if ( ! editor.hasFocus() || pending.current.html ) return;
						var tree = T.parse( editor.getValue() );
						var node = T.nodeAt( tree, editor.indexFromPos( editor.getCursor() ) );
						var key = node ? node.path.join( '.' ) : '';
						if ( node && key !== lastCursorPath.current ) {
							lastCursorPath.current = key;
							fromCursor.current = true;
							latest.current.onSelectPath( node.path, node.tag );
						}
					} );
				}
				// Keep Gutenberg's shortcuts out of the code.
				cm.getWrapperElement().addEventListener( 'keydown', function ( event ) {
					if ( event.key !== 'Escape' ) event.stopPropagation();
				} );
				editors.current[ pane.key ] = cm;
			} );
			return function () {
				Object.keys( editors.current ).forEach( function ( key ) {
					var cm = editors.current[ key ];
					clearTimeout( timers.current[ key ] );
					if ( pending.current[ key ] ) {
						var update = {};
						update[ PANES.filter( function ( p ) { return p.key === key; } )[ 0 ].attr ] = cm.getValue();
						latest.current.setAttributes( update );
					}
					if ( cm && cm.toTextArea ) cm.toTextArea();
				} );
				editors.current = {};
			};
		}, [] );

		// Take outside changes (visual edits, undo) unless the user is typing.
		useEffect( function () {
			PANES.forEach( function ( pane ) {
				var cm = editors.current[ pane.key ];
				var value = String( attributes[ pane.attr ] || '' );
				var area = areas.current[ pane.key ];
				if ( ! cm && area && ! pending.current[ pane.key ] && area.value !== value ) {
					area.value = value;
					return;
				}
				if ( ! cm || pending.current[ pane.key ] || cm.getValue() === value ) return;
				var scroll = cm.getScrollInfo();
				var cursor = cm.getCursor();
				cm.setValue( value );
				cm.setCursor( cursor );
				cm.scrollTo( scroll.left, scroll.top );
			} );
		}, [ attributes.content, attributes.css, attributes.js ] );

		// Highlight the selected element and its rules.
		useEffect( function () {
			marks.current.forEach( function ( m ) { m.clear(); } );
			marks.current = [];
			var html = editors.current.html;
			var css = editors.current.css;
			var node = props.node;
			if ( html && node && html.getValue() === String( attributes.content || '' ) ) {
				var end = node.closeEnd !== null ? node.closeEnd : node.openEnd;
				marks.current.push( html.markText( html.posFromIndex( node.openStart ), html.posFromIndex( end ), { className: 'pbv-cm-element' } ) );
				marks.current.push( html.markText( html.posFromIndex( node.openStart ), html.posFromIndex( node.openEnd ), { className: 'pbv-cm-open' } ) );
				if ( ! fromCursor.current ) {
					html.scrollIntoView( { from: html.posFromIndex( node.openStart ), to: html.posFromIndex( Math.min( end, node.openStart + 400 ) ) }, 40 );
				}
			}
			if ( css && props.rules && css.getValue() === String( attributes.css || '' ) ) {
				props.rules.forEach( function ( rule, i ) {
					marks.current.push( css.markText( css.posFromIndex( rule.offset ), css.posFromIndex( rule.end ), { className: 'pbv-cm-rule' } ) );
					if ( i === 0 && ! fromCursor.current ) {
						css.scrollIntoView( css.posFromIndex( rule.offset ), 40 );
					}
				} );
			}
			fromCursor.current = false;
		}, [ props.node && props.node.id, props.node && props.node.openStart, attributes.content, attributes.css, props.rules && props.rules.length ] );

		// Place the cursor where a "show code" action asked for.
		useEffect( function () {
			var focus = props.focus;
			if ( ! focus || focus.at <= consumedFocus ) return;
			consumedFocus = focus.at;
			var cm = editors.current[ focus.tab ];
			if ( ! cm ) return;
			var pos = cm.posFromIndex( focus.offset || 0 );
			cm.focus();
			cm.setCursor( pos );
			cm.scrollIntoView( pos, 60 );
		}, [ props.focus && props.focus.at ] );

		useEffect( function () {
			Object.keys( editors.current ).forEach( function ( key ) { editors.current[ key ].refresh(); } );
		}, [ height ] );

		// Pointer capture keeps the drag working over the editor iframe.
		function startResize( event ) {
			if ( event.button !== 0 ) return;
			event.preventDefault();
			var handle = event.currentTarget;
			var startY = event.clientY;
			var startH = height;
			var max = Math.round( window.innerHeight * 0.75 );
			var id = event.pointerId;
			function move( e ) {
				setHeight( Math.max( 160, Math.min( max, startH + startY - e.clientY ) ) );
			}
			function up() {
				handle.removeEventListener( 'pointermove', move );
				handle.removeEventListener( 'pointerup', up );
				handle.removeEventListener( 'pointercancel', up );
				handle.removeEventListener( 'lostpointercapture', up );
				try { handle.releasePointerCapture( id ); } catch ( e ) {}
				try {
					window.localStorage.setItem( 'gtPbDockHeight', String( heightRef() ) );
				} catch ( e ) {}
			}
			try { handle.setPointerCapture( id ); } catch ( e ) {}
			handle.addEventListener( 'pointermove', move );
			handle.addEventListener( 'pointerup', up );
			handle.addEventListener( 'pointercancel', up );
			handle.addEventListener( 'lostpointercapture', up );
		}

		var heightNow = useRef( height );
		heightNow.current = height;
		function heightRef() { return heightNow.current; }

		var label = props.node ? props.label : __( 'Section', TD );

		return createPortal(
			el( 'section', { className: 'pbv-dock', style: { height: height + 'px' }, 'aria-label': __( 'Section code', TD ) },
				el( 'div', {
					className: 'pbv-dock-resize',
					role: 'separator',
					'aria-orientation': 'horizontal',
					'aria-label': __( 'Resize the code panel', TD ),
					tabIndex: 0,
					onPointerDown: startResize,
					onKeyDown: function ( event ) {
						if ( event.key === 'ArrowUp' ) setHeight( Math.min( Math.round( window.innerHeight * 0.75 ), height + 24 ) );
						if ( event.key === 'ArrowDown' ) setHeight( Math.max( 160, height - 24 ) );
					}
				} ),
				el( 'header', { className: 'pbv-dock-head' },
					icon( 'code' ),
					el( 'strong', null, __( 'Code', TD ) ),
					el( 'code', { className: 'pbv-dock-target' }, label ),
					el( 'span', { className: 'pbv-dock-spacer' } ),
					el( 'button', {
						type: 'button',
						className: 'pbv-dock-close',
						'aria-label': __( 'Close the code panel', TD ),
						onClick: props.onClose
					}, icon( 'x' ) )
				),
				el( 'div', { className: 'pbv-dock-panes' },
					PANES.map( function ( pane ) {
						var size = String( attributes[ pane.attr ] || '' ).length;
						return el( 'div', { key: pane.key, className: 'pbv-dock-pane pbv-dock-pane--' + pane.key },
							el( 'div', { className: 'pbv-dock-pane-head' },
								el( 'span', null, pane.label ),
								el( 'span', { className: 'pbv-dock-size' }, size >= 1024 ? ( size / 1024 ).toFixed( 1 ) + ' KB' : size + ' B' )
							),
							el( 'div', { className: 'pbv-dock-editor' },
								el( 'textarea', {
									ref: function ( node ) { areas.current[ pane.key ] = node; },
									defaultValue: String( attributes[ pane.attr ] || '' ),
									'aria-label': pane.label,
									spellCheck: false
								} )
							)
						);
					} )
				)
			),
			host()
		);
	}

	window.gtPbVisualDock = { Dock: Dock, flush: flushAll };
} )( window.wp );
