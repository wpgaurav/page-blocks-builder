/**
 * Shared classes for Visual mode: site-wide classes stored as gt_pbb_class
 * records (pbb-class-{slug}) and printed only on pages that use them.
 *
 * Rules are { breakpoint: { state: { property: value } } }, the same shape
 * the server compiles in GT_PB_Editor_Design::compile().
 *
 * Saving: each class has one save in flight at a time. An edit counter per
 * class decides what a response means: when nothing changed locally since
 * the request went out, the server's cleaned rules replace the local ones;
 * otherwise the local rules stay and one more save follows. A failed save
 * keeps the local rules and retries with backoff; a conflict reloads that
 * class alone and re-applies the properties edited here on top.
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
	var sync = {}; // slug => save state, see state()

	var DELAY = 600;
	var MAX_ATTEMPTS = 3;
	var NAME = /^[a-z0-9-]{1,32}$/;

	// These mirror GT_PB_Editor_Design::valid_value() and WordPress's
	// safecss_filter_attr(). Keep them in step with the server.
	var FORBIDDEN = /[;{}<>@\\]|\/\*|url\s*\(|!important/i;
	var UNSAFE = /[\\(&=}]|\/\*/;
	var GRADIENT = /(?:repeating-)?(?:linear|radial|conic)-gradient\((?:[^()]|\([^()]*\))*\)/g;
	var FUNCTIONS = new RegExp(
		'\\b(?:' +
			// General purpose value functions.
			'var|calc|min|max|minmax|clamp|repeat' +
			// Transform functions.
			'|matrix|matrix3d|perspective' +
			'|rotate|rotate3d|rotateX|rotateY|rotateZ' +
			'|scale|scale3d|scaleX|scaleY|scaleZ' +
			'|skew|skewX|skewY' +
			'|translate|translate3d|translateX|translateY|translateZ' +
			// Basic shape functions, as used by clip-path.
			'|circle|ellipse|inset|path|polygon|rect|shape|xywh' +
		')\\(',
		'g'
	);

	function state( slug ) {
		if ( ! sync[ slug ] ) {
			sync[ slug ] = {
				seq: 0, // local edits
				saved: 0, // edits the server has
				inflight: null,
				again: false,
				attempts: 0,
				conflicts: 0,
				status: 'saved',
				error: '',
				timer: null,
				changes: {}, // edits not yet saved, for re-applying after a conflict
			};
		}
		return sync[ slug ];
	}

	function clone( value ) {
		return JSON.parse( JSON.stringify( value ) );
	}

	function isObject( value ) {
		return !! value && typeof value === 'object' && ! Array.isArray( value );
	}

	// PHP encodes empty rules as []. Keep them as objects keyed by
	// breakpoint and state.
	function normalize( record ) {
		if ( ! record ) return record;
		var rules = isObject( record.rules ) ? record.rules : {};
		Object.keys( rules ).forEach( function ( device ) {
			if ( ! isObject( rules[ device ] ) ) {
				rules[ device ] = {};
			}
			Object.keys( rules[ device ] ).forEach( function ( name ) {
				if ( ! isObject( rules[ device ][ name ] ) ) {
					rules[ device ][ name ] = {};
				}
			} );
		} );
		record.rules = rules;
		return record;
	}

	function emit() {
		listeners.slice().forEach( function ( fn ) {
			try { fn(); } catch ( e ) { window.console && window.console.error( e ); }
		} );
	}

	function setStatus( slug, status, error ) {
		var s = state( slug );
		error = error || '';
		if ( s.status === status && s.error === error ) return;
		s.status = status;
		s.error = error;
		emit();
	}

	function errorMessage( error ) {
		return String( ( error && error.message ) || error || 'Saving failed.' );
	}

	function isConflict( error ) {
		return !! error && ( error.code === 'pbb_class_conflict' || ( error.data && error.data.status === 409 ) );
	}

	/* ---------------------------------------------------------------- *
	 * Validation
	 * ---------------------------------------------------------------- */

	/** PHP's trim(): only these characters. */
	function phpTrim( value ) {
		return String( value ).replace( /^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, '' );
	}

	/** Length in UTF-8 bytes, as PHP's strlen() counts. */
	function byteLength( value ) {
		var bytes = 0;
		for ( var i = 0; i < value.length; i++ ) {
			var code = value.charCodeAt( i );
			if ( code < 0x80 ) bytes += 1;
			else if ( code < 0x800 ) bytes += 2;
			else if ( code >= 0xd800 && code <= 0xdbff && i + 1 < value.length ) { bytes += 4; i++; }
			else bytes += 3;
		}
		return bytes;
	}

	/**
	 * Remove allowed functions with balanced parentheses, the way
	 * safecss_filter_attr() does with its recursive pattern.
	 */
	function stripFunctions( text ) {
		var out = '';
		var from = 0;
		var match;
		FUNCTIONS.lastIndex = 0;
		while ( ( match = FUNCTIONS.exec( text ) ) ) {
			var depth = 0;
			var end = -1;
			for ( var i = match.index + match[ 0 ].length - 1; i < text.length; i++ ) {
				if ( text[ i ] === '(' ) {
					depth++;
				} else if ( text[ i ] === ')' && --depth === 0 ) {
					end = i;
					break;
				}
			}
			if ( end === -1 ) {
				// Unbalanced: PCRE moves on to the next position.
				FUNCTIONS.lastIndex = match.index + 1;
				continue;
			}
			out += text.slice( from, match.index );
			from = end + 1;
			FUNCTIONS.lastIndex = from;
		}
		return out + text.slice( from );
	}

	/**
	 * Whether the server stores this value for this property: the checks in
	 * GT_PB_Editor_Design::valid_value(), then safecss_filter_attr()'s.
	 */
	function validValue( property, value ) {
		if ( typeof value !== 'string' ) return false;
		var trimmed = phpTrim( value );
		if ( trimmed === '' || byteLength( trimmed ) > 180 || FORBIDDEN.test( trimmed ) ) return false;
		var test = phpTrim( ( property + ':' + trimmed ).replace( /\0/g, '' ).replace( /[\n\r\t]/g, '' ) );
		var custom = /^--/.test( property );
		if ( property === 'background' || property === 'background-image' || ( custom && test.indexOf( '-gradient(' ) !== -1 ) ) {
			test = test.replace( GRADIENT, '' );
		}
		return ! UNSAFE.test( stripFunctions( test ) );
	}

	/* ---------------------------------------------------------------- *
	 * Records
	 * ---------------------------------------------------------------- */

	function applyChange( rules, device, name, property, value ) {
		rules[ device ] = rules[ device ] || {};
		rules[ device ][ name ] = rules[ device ][ name ] || {};
		if ( value === null ) {
			delete rules[ device ][ name ][ property ];
		} else {
			rules[ device ][ name ][ property ] = value;
		}
		if ( ! Object.keys( rules[ device ][ name ] ).length ) delete rules[ device ][ name ];
		if ( ! Object.keys( rules[ device ] ).length ) delete rules[ device ];
	}

	function hasPending( slug ) {
		return !! sync[ slug ] && sync[ slug ].seq !== sync[ slug ].saved;
	}

	/**
	 * Take the server's copy of a record and re-apply the edits made here
	 * that it doesn't have yet: last write wins, per property.
	 */
	function rebase( record, server ) {
		var s = state( server.slug );
		var rules = clone( normalize( server ).rules );
		Object.keys( s.changes ).forEach( function ( key ) {
			var change = s.changes[ key ];
			applyChange( rules, change.device, change.state, change.property, change.value );
		} );
		record.id = server.id;
		record.slug = server.slug;
		record.title = server.title;
		record.hash = server.hash;
		record.rules = rules;
		return record;
	}

	function load( force ) {
		if ( loading && ! force ) return loading;
		if ( ! wp.apiFetch ) return Promise.resolve( records );
		loading = wp.apiFetch( { path: route } ).then( function ( list ) {
			var next = {};
			( Array.isArray( list ) ? list : [] ).forEach( function ( r ) {
				r = normalize( r );
				next[ r.slug ] = records[ r.slug ] && hasPending( r.slug ) ? rebase( records[ r.slug ], r ) : r;
			} );
			// Keep classes with unsaved edits even if the list missed them.
			Object.keys( records ).forEach( function ( slug ) {
				if ( ! next[ slug ] && hasPending( slug ) ) next[ slug ] = records[ slug ];
			} );
			records = next;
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

	/** One record from the server, or null when it no longer exists. */
	function fetchOne( slug ) {
		return wp.apiFetch( { path: route + '?slug=' + encodeURIComponent( slug ) } ).then( function ( list ) {
			return Array.isArray( list ) && list[ 0 ] ? normalize( list[ 0 ] ) : null;
		} );
	}

	function className( slug ) {
		return 'pbb-class-' + slug;
	}

	function slugOf( name ) {
		var m = /^pbb-class-([a-z0-9-]+)$/.exec( String( name || '' ) );
		return m ? m[ 1 ] : null;
	}

	/**
	 * Shared class names used in class attributes of an HTML string. The
	 * attribute name must not follow a word character or dash, so
	 * data-class="pbb-class-x" doesn't count (as on the server).
	 */
	function classesIn( html ) {
		var found = {};
		String( html || '' ).replace( /(^|[^\w-])class\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, function ( all, pre, value ) {
			value.replace( /(^|[\s"'])(pbb-class-[a-z0-9-]+)(?=$|[\s"'])/g, function ( m, before, name ) {
				found[ name ] = true;
				return m;
			} );
			return all;
		} );
		return Object.keys( found );
	}

	/**
	 * CSS for one record, matching the server's compile(): breakpoints and
	 * states in their registered order, properties in the server's order.
	 */
	function compile( record ) {
		if ( ! record || ! record.rules ) return '';
		var breakpoints = api.breakpoints || { desktop: 0 };
		var states = api.states || { base: '' };
		var order = Array.isArray( settings.properties ) && settings.properties.length ? settings.properties : null;
		var selector = '.' + className( record.slug );
		var css = '';
		Object.keys( breakpoints ).forEach( function ( device ) {
			var byState = record.rules[ device ];
			if ( ! byState ) return;
			var rules = '';
			Object.keys( states ).forEach( function ( name ) {
				var decls = byState[ name ];
				if ( ! decls ) return;
				var props = order ? order.filter( function ( prop ) {
					return Object.prototype.hasOwnProperty.call( decls, prop );
				} ) : Object.keys( decls );
				var body = '';
				props.forEach( function ( prop ) {
					body += prop + ':' + decls[ prop ] + ( device !== 'desktop' ? '!important' : '' ) + ';';
				} );
				if ( body ) rules += selector + states[ name ] + '{' + body + '}';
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

	/* ---------------------------------------------------------------- *
	 * Saving
	 * ---------------------------------------------------------------- */

	function schedule( slug, delay ) {
		var s = state( slug );
		clearTimeout( s.timer );
		s.timer = setTimeout( function () {
			s.timer = null;
			flush( slug );
		}, delay );
	}

	/** After a request settles: send the follow-up a mid-flight edit asked for. */
	function settle( slug ) {
		var s = state( slug );
		s.inflight = null;
		if ( s.again ) {
			s.again = false;
			return flush( slug );
		}
		// Otherwise a scheduled save is still waiting to send newer edits.
		setStatus( slug, s.seq === s.saved ? 'saved' : 'dirty', '' );
		return null;
	}

	/**
	 * Save one class now, unless a save is already in flight: then mark it
	 * for exactly one follow-up once that save finishes.
	 *
	 * @return {Promise<Object|null>} The record, or null when nothing saved.
	 */
	function flush( slug ) {
		var s = state( slug );
		var record = records[ slug ];
		if ( ! record || ! wp.apiFetch ) return Promise.resolve( null );
		if ( s.inflight ) {
			s.again = true;
			return s.inflight;
		}
		if ( s.seq === s.saved ) {
			setStatus( slug, 'saved', '' );
			return Promise.resolve( record );
		}
		var sent = s.seq;
		setStatus( slug, 'saving', s.error );
		s.inflight = wp.apiFetch( {
			path: route,
			method: 'POST',
			data: { id: record.id, title: record.title, rules: clone( record.rules ), hash: record.hash },
		} ).then( function ( saved ) {
			saved = normalize( saved );
			var current = records[ slug ] || record;
			s.saved = Math.max( s.saved, sent );
			s.attempts = 0;
			s.conflicts = 0;
			Object.keys( s.changes ).forEach( function ( key ) {
				if ( s.changes[ key ].seq <= sent ) delete s.changes[ key ];
			} );
			current.id = saved.id;
			current.title = saved.title;
			current.hash = saved.hash;
			// No edit since this request left: the server's cleaned rules
			// are the truth. Otherwise keep the newer local rules.
			if ( s.seq === sent ) current.rules = saved.rules;
			records[ slug ] = current;
			emit();
			var next = settle( slug );
			return next || current;
		}, function ( error ) {
			var message = errorMessage( error );
			/**
			 * Fires when saving a shared class fails.
			 *
			 * @param {Object} error The REST error.
			 * @param {string} slug  Record slug.
			 */
			api.doAction( 'pbb.sharedClass.error', error, slug );

			if ( isConflict( error ) && s.conflicts < MAX_ATTEMPTS ) {
				s.conflicts++;
				return fetchOne( slug ).then( function ( server ) {
					s.inflight = null;
					if ( ! server ) {
						setStatus( slug, 'error', message );
						return null;
					}
					rebase( records[ slug ] || record, server );
					s.again = false;
					emit();
					return flush( slug );
				}, function ( reloadError ) {
					s.inflight = null;
					setStatus( slug, 'error', errorMessage( reloadError ) );
					return null;
				} );
			}

			s.attempts++;
			s.inflight = null;
			if ( ! isConflict( error ) && s.attempts < MAX_ATTEMPTS ) {
				// The retry also carries any edit made meanwhile.
				s.again = false;
				setStatus( slug, 'dirty', message );
				schedule( slug, 1000 * Math.pow( 2, s.attempts - 1 ) );
				return null;
			}
			s.attempts = 0;
			s.conflicts = 0;
			setStatus( slug, 'error', message );
			// An edit made during the last attempt still gets its save.
			if ( s.again ) {
				s.again = false;
				schedule( slug, DELAY );
			}
			return null;
		} );
		return s.inflight;
	}

	/**
	 * Change one record's declarations for a breakpoint and state. Applies
	 * at once in the editor and saves after a short pause.
	 *
	 * @param {string} slug    Record slug.
	 * @param {string} device  Breakpoint name.
	 * @param {string} name    State name.
	 * @param {Object} changes { property: value | null }.
	 * @return {boolean} False, with nothing applied, when a property isn't
	 *                   allowed or a value is one the server would drop.
	 */
	function setRules( slug, device, name, changes ) {
		var record = records[ slug ];
		if ( ! record || ! canManage() || ! NAME.test( String( device ) ) || ! NAME.test( String( name ) ) || ! isObject( changes ) ) return false;
		var applied = [];
		var ok = Object.keys( changes ).every( function ( prop ) {
			var value = changes[ prop ];
			if ( value === null || value === undefined || value === '' ) {
				applied.push( [ prop, null ] );
				return true;
			}
			value = String( value );
			if ( ! allowed( prop ) || ! validValue( prop, value ) ) return false;
			applied.push( [ prop, phpTrim( value ) ] );
			return true;
		} );
		if ( ! ok ) return false;

		var s = state( slug );
		var rules = clone( normalize( record ).rules );
		s.seq++;
		applied.forEach( function ( pair ) {
			applyChange( rules, device, name, pair[ 0 ], pair[ 1 ] );
			s.changes[ device + '\n' + name + '\n' + pair[ 0 ] ] = { device: device, state: name, property: pair[ 0 ], value: pair[ 1 ], seq: s.seq };
		} );
		record.rules = rules;
		setStatus( slug, 'dirty', s.error );
		emit();
		schedule( slug, DELAY );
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

	/**
	 * Save state of one class: 'saved', 'saving', 'dirty' (edits waiting to
	 * save, or a failed save that will retry) or 'error' (gave up; the edits
	 * are kept and the next edit tries again).
	 */
	function status( slug ) {
		return sync[ slug ] ? sync[ slug ].status : 'saved';
	}

	/** The last save error for a class, or ''. */
	function lastError( slug ) {
		return sync[ slug ] ? sync[ slug ].error : '';
	}

	function subscribe( fn ) {
		listeners.push( fn );
		return function () {
			var at = listeners.indexOf( fn );
			if ( at !== -1 ) listeners.splice( at, 1 );
		};
	}

	/** React hook: re-render when records or save states change; loads them once. */
	function useShared() {
		var counter = wp.element.useState( 0 );
		wp.element.useEffect( function () {
			var unsubscribe = subscribe( function () { counter[ 1 ]( function ( n ) { return n + 1; } ); } );
			if ( ! loaded ) load();
			return unsubscribe;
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
		save: flush,
		status: status,
		lastError: lastError,
		validValue: validValue,
		canManage: canManage,
		allowed: allowed,
		subscribe: subscribe,
		useShared: useShared
	};
} )( window.wp );
