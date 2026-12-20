/**
 * Page Blocks Builder public editor API: window.pbb.
 *
 * Extensions enqueue a script that depends on the `gt-pb-api` handle (from the
 * gt_pb_editor_enqueue action) and call window.pbb directly. See docs/hooks.md.
 *
 * @since 4.4.0
 */
( function ( wp ) {
	'use strict';

	if ( ! wp || ! wp.hooks || window.pbb ) {
		return;
	}

	var hooks = wp.hooks;
	var settings = window.gtPbApiSettings || {};
	var controls = [];
	var elementActions = [];
	var STORE = 'gt-pb/visual';

	function slot( name ) {
		return wp.components && wp.components.createSlotFill ? wp.components.createSlotFill( name ) : null;
	}

	var slots = {
		PbbInspectorTop: slot( 'PbbInspectorTop' ),
		PbbInspectorBottom: slot( 'PbbInspectorBottom' ),
		PbbElementPanel: slot( 'PbbElementPanel' ),
		PbbElementToolbar: slot( 'PbbElementToolbar' )
	};

	function validName( name ) {
		return typeof name === 'string' && /^[a-z0-9][a-z0-9/_-]{0,63}$/.test( name );
	}

	function addUnique( list, def, kind ) {
		if ( ! def || ! validName( def.name ) ) {
			throw new Error( 'pbb.' + kind + ': a name of lowercase letters, digits, "/", "_" or "-" is required.' );
		}
		for ( var i = 0; i < list.length; i++ ) {
			if ( list[ i ].name === def.name ) {
				list.splice( i, 1 );
				break;
			}
		}
		list.push( def );
		list.sort( function ( a, b ) { return ( a.priority || 10 ) - ( b.priority || 10 ); } );
		return function unregister() {
			var at = list.indexOf( def );
			if ( at !== -1 ) {
				list.splice( at, 1 );
			}
		};
	}

	/**
	 * Register a control for the selected element's inspector panel.
	 *
	 * @param {Object}   def
	 * @param {string}   def.name     Unique name, e.g. "my-addon/aspect-ratio".
	 * @param {string}   def.label    Heading shown above the control.
	 * @param {Function} def.render   ( ctx ) => element. ctx is described in docs/hooks.md.
	 * @param {Function} [def.isVisible] ( ctx ) => boolean.
	 * @param {number}   [def.priority] Lower renders first. Default 10.
	 * @return {Function} Unregister callback.
	 */
	function registerControl( def ) {
		if ( ! def || typeof def.render !== 'function' ) {
			throw new Error( 'pbb.registerControl: render( ctx ) is required.' );
		}
		return addUnique( controls, def, 'registerControl' );
	}

	/**
	 * Register a button in the selected element's toolbar.
	 *
	 * @param {Object}   def
	 * @param {string}   def.name      Unique name.
	 * @param {string}   def.label     Accessible label and tooltip.
	 * @param {string}   [def.icon]    Dashicon name or icon element.
	 * @param {Function} def.onClick   ( ctx ) => void.
	 * @param {Function} [def.isVisible] ( ctx ) => boolean.
	 * @param {number}   [def.priority] Lower renders first. Default 10.
	 * @return {Function} Unregister callback.
	 */
	function registerElementAction( def ) {
		if ( ! def || typeof def.onClick !== 'function' || typeof def.label !== 'string' ) {
			throw new Error( 'pbb.registerElementAction: label and onClick( ctx ) are required.' );
		}
		return addUnique( elementActions, def, 'registerElementAction' );
	}

	function visible( list, ctx ) {
		return list.filter( function ( def ) {
			try {
				return typeof def.isVisible !== 'function' || def.isVisible( ctx );
			} catch ( e ) {
				window.console && window.console.error( e );
				return false;
			}
		} );
	}

	function dockDefault() {
		try {
			return window.localStorage.getItem( 'gtPbDockOpen' ) === '1';
		} catch ( e ) {
			return false;
		}
	}

	function rememberDock( open ) {
		try {
			window.localStorage.setItem( 'gtPbDockOpen', open ? '1' : '0' );
		} catch ( e ) {}
	}

	// Which element is selected inside which Page Block. Extensions read it
	// with wp.data.select( 'gt-pb/visual' ).getSelection().
	if ( wp.data && wp.data.createReduxStore && wp.data.register && ! wp.data.select( STORE ) ) {
		wp.data.register( wp.data.createReduxStore( STORE, {
			reducer: function ( state, action ) {
				state = state || { clientId: null, path: null, tag: null, dock: { open: dockDefault(), focus: null } };
				switch ( action.type ) {
					case 'SELECT_ELEMENT':
						return Object.assign( {}, state, { clientId: action.clientId, path: action.path, tag: action.tag } );
					case 'CLEAR_ELEMENT':
						return action.clientId && action.clientId !== state.clientId ? state : Object.assign( {}, state, { clientId: null, path: null, tag: null } );
					case 'SET_DOCK':
						rememberDock( action.open );
						return Object.assign( {}, state, { dock: { open: action.open, focus: action.focus || null } } );
				}
				return state;
			},
			actions: {
				selectElement: function ( clientId, path, tag ) {
					return { type: 'SELECT_ELEMENT', clientId: clientId, path: Array.isArray( path ) ? path.slice() : null, tag: tag || null };
				},
				clearElement: function ( clientId ) {
					return { type: 'CLEAR_ELEMENT', clientId: clientId || null };
				},
				// Open or close the code panel; focus is { tab, offset } to
				// place the cursor.
				setDock: function ( open, focus ) {
					return { type: 'SET_DOCK', open: !! open, focus: focus ? { tab: focus.tab || 'html', offset: focus.offset || 0, at: Date.now() } : null };
				}
			},
			selectors: {
				getSelection: function ( state ) { return state; },
				getSelectedPath: function ( state, clientId ) {
					return state.clientId === clientId ? state.path : null;
				},
				getDock: function ( state ) { return state.dock; }
			}
		} ) );
	}

	window.pbb = {
		version: settings.version || '',
		store: STORE,
		breakpoints: settings.breakpoints || { desktop: 0 },
		states: settings.states || { base: '' },
		slots: slots,
		addFilter: hooks.addFilter,
		removeFilter: hooks.removeFilter,
		applyFilters: hooks.applyFilters,
		addAction: hooks.addAction,
		removeAction: hooks.removeAction,
		doAction: hooks.doAction,
		registerControl: registerControl,
		registerElementAction: registerElementAction,
		getControls: function ( ctx ) { return ctx ? visible( controls, ctx ) : controls.slice(); },
		getElementActions: function ( ctx ) { return ctx ? visible( elementActions, ctx ) : elementActions.slice(); }
	};

	hooks.doAction( 'pbb.api.ready', window.pbb );
} )( window.wp );
