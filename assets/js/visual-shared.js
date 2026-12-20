/**
 * Shared classes for Visual mode: site-wide classes stored as gt_pbb_class
 * records (pbb-class-{slug}) and printed only on pages that use them.
 *
 * Rules are { breakpoint: { state: { property: value } } }, the same shape
 * the server compiles in GT_PB_Editor_Design::compile().
 *
 * @since 4.4.0
 */
( function ( wp ) {
	'use strict';

	var api = window.pbb;
	if ( ! wp || ! api ) {
		return;
	}

	var settings = ( window.gtPbApiSettings && window.gtPbApiSettings.sharedClasses ) || {};
	var route = settings.route || '/pbb/v1/design-classes';
	var records = {}; // slug => { id, slug, title, rules, hash }
	var loaded = false;
	var loading = null;
	var listeners = [];
	var timers = {};
	var queued = {};

	// PHP encodes empty rules as []. Keep them as objects keyed by
	// breakpoint and state.
	function normalize( record ) {
		if ( ! record ) return record;
		var rules = record.rules && typeof record.rules === 'object' && ! Array.isArray( record.rules ) ? record.rules : {};
		Object.keys( rules ).forEach( function ( device ) {
			if ( ! rules[ device ] || typeof rules[ device ] !== 'object' || Array.isArray( rules[ device ] ) ) {
				rules[ device ] = {};
			}
		} );
		record.rules = rules;
		return record;
	}

	function emit() {
		listeners.slice().forEach( function ( fn ) {
			try { fn(); } catch ( e ) { window.console && window.console.error( e ); }
		} );
	}

	function load( force ) {
		if ( loading && ! force ) return loading;
		if ( ! wp.apiFetch ) return Promise.resolve( records );
		loading = wp.apiFetch( { path: route } ).then( function ( list ) {
			records = {};
			( Array.isArray( list ) ? list : [] ).forEach( function ( r ) { records[ r.slug ] = normalize( r ); } );
			loaded = true;
			emit();
			return records;
		} ).catch( function () {
			loaded = true;
			emit();
			return records;
		} );
		return loading;
	}

	function className( slug ) {
		return 'pbb-class-' + slug;
	}

	function slugOf( name ) {
		var m = /^pbb-class-([a-z0-9-]+)$/.exec( String( name || '' ) );
		return m ? m[ 1 ] : null;
	}

	/** Shared class names used in class attributes of an HTML string. */
	function classesIn( html ) {
		var found = {};
		String( html || '' ).replace( /\bclass\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, function ( all, value ) {
			value.replace( /(^|[\s"'])(pbb-class-[a-z0-9-]+)(?=$|[\s"'])/g, function ( m, pre, name ) {
				found[ name ] = true;
				return m;
			} );
			return all;
		} );
		return Object.keys( found );
	}

	/** CSS for one record, matching the server's compile(). */
	function compile( record ) {
		if ( ! record || ! record.rules ) return '';
		var breakpoints = api.breakpoints || { desktop: 0 };
		var states = api.states || { base: '' };
		var selector = '.' + className( record.slug );
		var css = '';
		Object.keys( breakpoints ).forEach( function ( device ) {
			var byState = record.rules[ device ];
			if ( ! byState ) return;
			var rules = '';
			Object.keys( states ).forEach( function ( state ) {
				var decls = byState[ state ];
				if ( ! decls ) return;
				var body = '';
				Object.keys( decls ).forEach( function ( prop ) {
					body += prop + ':' + decls[ prop ] + ( device !== 'desktop' ? '!important' : '' ) + ';';
				} );
				if ( body ) rules += selector + states[ state ] + '{' + body + '}';
			} );
			if ( ! rules ) return;
			var width = breakpoints[ device ];
			css += width ? '@media(max-width:' + width + 'px){' + rules + '}' : rules;
		} );
		return css;
	}

	/** CSS for every shared class an HTML string uses. */
	function cssFor( html ) {
		return classesIn( html ).map( function ( name ) {
			var slug = slugOf( name );
			return slug && records[ slug ] ? compile( records[ slug ] ) : '';
		} ).join( '' );
	}

	function canManage() {
		return !! settings.canManage;
	}

	function allowed( property ) {
		return ( settings.properties || [] ).indexOf( property ) !== -1;
	}

	function save( slug ) {
		var record = records[ slug ];
		if ( ! record || ! wp.apiFetch ) return Promise.resolve( null );
		return wp.apiFetch( { path: route, method: 'POST', data: { id: record.id, title: record.title, rules: record.rules, hash: record.hash } } ).then( function ( saved ) {
			// Keep edits made while this save was in flight.
			var current = records[ saved.slug ];
			saved = normalize( saved );
			if ( current && JSON.stringify( current.rules ) !== JSON.stringify( saved.rules ) ) {
				saved.rules = current.rules;
				clearTimeout( timers[ saved.slug ] );
				timers[ saved.slug ] = setTimeout( function () { save( saved.slug ).catch( function () {} ); }, 600 );
			}
			records[ saved.slug ] = saved;
			emit();
			return saved;
		} ).catch( function ( error ) {
			if ( error && error.code === 'pbb_class_conflict' ) {
				load( true );
			}
			api.doAction( 'pbb.sharedClass.error', error, slug );
			throw error;
		} );
	}

	/**
	 * Change one record's declarations for a breakpoint and state. Applies
	 * at once in the editor and saves after a short pause.
	 *
	 * @param {string} slug    Record slug.
	 * @param {string} device  Breakpoint name.
	 * @param {string} state   State name.
	 * @param {Object} changes { property: value | null }.
	 * @return {boolean} False when not allowed.
	 */
	function setRules( slug, device, state, changes ) {
		var record = records[ slug ];
		if ( ! record || ! canManage() ) return false;
		var rules = JSON.parse( JSON.stringify( normalize( record ).rules ) );
		rules[ device ] = rules[ device ] || {};
		rules[ device ][ state ] = rules[ device ][ state ] || {};
		var ok = true;
		Object.keys( changes ).forEach( function ( prop ) {
			var value = changes[ prop ];
			if ( value === null || value === undefined || value === '' ) {
				delete rules[ device ][ state ][ prop ];
				return;
			}
			if ( ! allowed( prop ) || /[;{}<>@\\]|\/\*|url\s*\(|!important/i.test( String( value ) ) ) {
				ok = false;
				return;
			}
			rules[ device ][ state ][ prop ] = String( value ).trim();
		} );
		if ( ! ok ) return false;
		if ( ! Object.keys( rules[ device ][ state ] ).length ) delete rules[ device ][ state ];
		if ( ! Object.keys( rules[ device ] ).length ) delete rules[ device ];
		record.rules = rules;
		emit();
		clearTimeout( timers[ slug ] );
		timers[ slug ] = setTimeout( function () {
			if ( queued[ slug ] ) return;
			queued[ slug ] = true;
			save( slug ).catch( function () {} ).then( function () { queued[ slug ] = false; } );
		}, 600 );
		/**
		 * Fires when a shared class's rules change in the editor.
		 *
		 * @param {Object} record The record, with its new rules.
		 */
		api.doAction( 'pbb.sharedClass.changed', record );
		return true;
	}

	/** Create a shared class. Resolves with its record. */
	function create( title ) {
		if ( ! canManage() || ! wp.apiFetch ) return Promise.reject( new Error( 'not-allowed' ) );
		return wp.apiFetch( { path: route, method: 'POST', data: { title: String( title ).slice( 0, 120 ), rules: {} } } ).then( function ( saved ) {
			saved = normalize( saved );
			records[ saved.slug ] = saved;
			emit();
			return saved;
		} );
	}

	/** React hook: re-render when records change; loads them once. */
	function useShared() {
		var state = wp.element.useState( 0 );
		wp.element.useEffect( function () {
			var fn = function () { state[ 1 ]( function ( n ) { return n + 1; } ); };
			listeners.push( fn );
			if ( ! loaded ) load();
			return function () {
				var at = listeners.indexOf( fn );
				if ( at !== -1 ) listeners.splice( at, 1 );
			};
		}, [] );
		return { records: records, loaded: loaded };
	}

	window.gtPbShared = {
		load: load,
		records: function () { return records; },
		get: function ( slug ) { return records[ slug ] || null; },
		className: className,
		slugOf: slugOf,
		classesIn: classesIn,
		compile: compile,
		cssFor: cssFor,
		setRules: setRules,
		create: create,
		canManage: canManage,
		allowed: allowed,
		subscribe: function ( fn ) {
			listeners.push( fn );
			return function () { var at = listeners.indexOf( fn ); if ( at !== -1 ) listeners.splice( at, 1 ); };
		},
		useShared: useShared
	};
} )( window.wp );
