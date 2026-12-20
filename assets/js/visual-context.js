/**
 * Shared element editing for Visual mode: the element context (ctx) that the
 * Layers, Element and Styles panels, toolbars and extensions act through.
 *
 * Used by the block editor canvas (visual-canvas.js) and the frontend
 * builder (builder-visual.js). Each host supplies how a change is stored
 * (commit) and how selection, notices and the code view work.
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

	var __ = wp.i18n.__;
	var TD = 'page-blocks-builder';

	function nodeInfo( node ) {
		var attrs = {};
		( node.attrs || [] ).forEach( function ( a ) {
			if ( ! ( a.name in attrs ) ) {
				attrs[ a.name ] = a.value;
			}
		} );
		return { id: node.id, tag: node.tag, path: node.path.slice(), attributes: attrs, canEditText: T.canEditText( node ) };
	}

	function labelFor( node ) {
		/**
		 * Filters an element's label in the breadcrumb, layers and inspector.
		 *
		 * @param {string} label   Default label, such as "h1.hero__title".
		 * @param {Object} element { id, tag, path, attributes, canEditText }.
		 */
		return String( api.applyFilters( 'pbb.layers.label', T.label( node ), nodeInfo( node ) ) );
	}

	/** Tag, id and sorted classes: identifies an element across edits. */
	function fingerprint( node ) {
		if ( ! node ) return null;
		var cls = ( T.getAttribute( node, 'class' ) || '' ).trim().split( /\s+/ ).filter( Boolean ).sort().join( '.' );
		return node.tag + '#' + ( T.getAttribute( node, 'id' ) || '' ) + '.' + cls;
	}

	/** { tag, fingerprint } of the element at a path in some HTML. */
	function describe( html, path ) {
		var node = path ? T.findByPath( T.parse( String( html || '' ) ), path ) : null;
		return node ? { tag: node.tag, fingerprint: fingerprint( node ) } : { tag: null, fingerprint: null };
	}

	var SCRIPT_URL = /^[\s\u0000-\u001f]*(?:j|&#0*106;?|&#x0*6a;?)/i;

	/**
	 * Whether an element or anything inside it carries script: event
	 * handler attributes, javascript: URLs or srcdoc. The canvas copy
	 * neutralises these, so text editing there would drop them from the
	 * source; such elements are edited in code instead.
	 */
	function hasScript( node ) {
		var found = false;
		( function walk( n ) {
			if ( found || ! n || n.type !== 'element' ) return;
			( n.attrs || [] ).forEach( function ( a ) {
				var v = String( a.value || '' ).replace( /[\s\u0000-\u001f]+/g, '' ).toLowerCase();
				if ( /^on/.test( a.name ) || a.name === 'srcdoc' || ( /^(href|src|action|formaction|xlink:href|data|to|from|values)$/.test( a.name ) && ( /^javascript:/.test( v ) || ( /^(&#|&colon)/.test( v ) && SCRIPT_URL.test( a.value ) ) ) ) ) {
					found = true;
				}
			} );
			( n.children || [] ).forEach( walk );
		} )( node );
		return found;
	}

	/**
	 * Open the media library for one image. Calls done( image ) with
	 * { id, url, alt, width, height, full } for the large size, or full when
	 * there is no large size.
	 */
	function pickImage( done, options ) {
		if ( ! wp.media ) {
			return false;
		}
		var frame = wp.media( {
			title: ( options && options.title ) || __( 'Choose an image', TD ),
			button: { text: ( options && options.button ) || __( 'Use this image', TD ) },
			library: { type: 'image' },
			multiple: false
		} );
		frame.on( 'select', function () {
			var a = frame.state().get( 'selection' ).first().toJSON();
			var size = ( a.sizes && ( a.sizes.large || a.sizes.full ) ) || { url: a.url, width: a.width, height: a.height };
			done( { id: a.id, url: size.url, alt: a.alt || '', width: size.width, height: size.height, full: a.url } );
		} );
		frame.open();
		return true;
	}

	/**
	 * @param {Object}   o
	 * @param {string}   o.key        Block clientId or builder section uid.
	 * @param {Object}   o.attributes The section's attributes.
	 * @param {string}   o.html       Section HTML.
	 * @param {string}   o.css        Section CSS.
	 * @param {Function} o.commit     ( update { content?, css? }, path|null ) => void.
	 * @param {Function} o.domFor     ( node ) => DOM element on the canvas, or null.
	 * @param {Function} o.select     ( node ) => void.
	 * @param {Function} o.editCode   ( offset, tab ) => void.
	 * @param {Function} [o.notice]   ( message ) => void; '' clears.
	 */
	function create( o ) {
		var html = String( o.html || '' );
		var css = String( o.css || '' );
		var tree = o.tree || T.parse( html );
		var sheet = o.sheet || T.parseCss( css );
		var notice = o.notice || function () {};

		function apply( result, failure ) {
			if ( ! result ) {
				notice( failure || __( 'This change could not be mapped to one place in the code. Edit it in the code view.', TD ) );
				return false;
			}
			notice( '' );
			/**
			 * Filters the section HTML a visual edit is about to save.
			 *
			 * @param {string} next  New HTML.
			 * @param {Object} patch { before, path, clientId, operation }.
			 */
			var next = api.applyFilters( 'pbb.patch.html', result.html, { before: html, path: result.path, clientId: o.key, operation: result.operation || '' } );
			if ( typeof next !== 'string' || next === html ) {
				return false;
			}
			o.commit( { content: next }, result.path || null );
			/**
			 * Fires after a visual edit changes the section HTML.
			 *
			 * @param {Object} change { clientId, before, after, path, operation }.
			 */
			api.doAction( 'pbb.element.changed', { clientId: o.key, before: html, after: next, path: result.path, operation: result.operation || '' } );
			return true;
		}

		function applyCss( next, meta ) {
			if ( typeof next !== 'string' ) {
				notice( __( 'That value can\'t be written to the CSS. Remove braces, semicolons and comments from it.', TD ) );
				return false;
			}
			notice( '' );
			var info = Object.assign( { before: css, clientId: o.key }, meta || {} );
			/**
			 * Filters the section CSS a style edit is about to save.
			 *
			 * @param {string} next New CSS.
			 * @param {Object} edit { before, clientId, selector, context, changes }.
			 */
			var filtered = api.applyFilters( 'pbb.patch.css', next, info );
			if ( typeof filtered !== 'string' || filtered === css ) {
				return false;
			}
			o.commit( { css: filtered }, undefined );
			/**
			 * Fires after a style edit changes the section CSS.
			 *
			 * @param {Object} edit { before, after, clientId, selector, context, changes }.
			 */
			api.doAction( 'pbb.styles.changed', Object.assign( {}, info, { after: filtered } ) );
			return true;
		}

		/**
		 * Insert markup after the node, inside it, or at the end of the
		 * section, with optional CSS rules ({ selector: declarations }), in
		 * one change.
		 */
		function insertMarkup( node, markup, where, extraCss ) {
			var r = null;
			if ( node && where === 'inside' ) r = T.patch.insertInside( tree, node, markup );
			if ( ! r && node && where !== 'end' ) r = T.patch.insertAfter( tree, node, markup );
			if ( ! r ) r = T.patch.append( tree, markup );
			var next = api.applyFilters( 'pbb.patch.html', r.html, { before: html, path: r.path, clientId: o.key, operation: 'insert' } );
			if ( typeof next !== 'string' || next === html ) {
				return false;
			}
			var update = { content: next };
			if ( extraCss && typeof extraCss === 'object' ) {
				var nextCss = css;
				Object.keys( extraCss ).forEach( function ( selector ) {
					var written = T.setDeclarations( nextCss, { selector: selector }, extraCss[ selector ] );
					if ( typeof written === 'string' ) nextCss = written;
				} );
				if ( nextCss !== css ) update.css = nextCss;
			}
			o.commit( update, r.path );
			api.doAction( 'pbb.element.changed', { clientId: o.key, before: html, after: next, path: r.path, operation: 'insert' } );
			return true;
		}

		function run( operation, n, a, b ) {
			var fn = T.patch[ operation ];
			var r = fn ? fn( tree, n, a, b ) : null;
			if ( r ) r.operation = operation;
			return apply( r );
		}

		function context( n ) {
			var dom = o.domFor ? o.domFor( n ) : null;
			var ctx = {
				clientId: o.key,
				attributes: o.attributes || { content: html, css: css },
				element: nodeInfo( n ),
				label: labelFor( n ),
				domElement: dom,
				rules: dom ? T.rulesForElement( sheet, dom ).map( function ( hit ) {
					return { selector: hit.selector, fullSelector: hit.rule.selector, context: hit.rule.context, declarations: hit.rule.declarations.map( function ( d ) { return { property: d.property, value: d.value, important: d.important }; } ), offset: hit.rule.selectorStart, end: hit.rule.end };
				} ) : [],
				setAttribute: function ( name, value ) { return run( 'setAttribute', n, name, value ); },
				// Several attributes in one change.
				setAttributes: function ( map ) {
					var current = { html: html, path: n.path };
					var ok = Object.keys( map ).every( function ( name ) {
						var t = T.parse( current.html );
						var target = T.findByPath( t, n.path );
						var r = target && T.patch.setAttribute( t, target, name, map[ name ] );
						if ( r ) current = r;
						return !! r;
					} );
					if ( ok ) current.operation = 'setAttributes';
					return apply( ok ? current : null );
				},
				// Replace an <img> from the media library.
				replaceImage: function () {
					return pickImage( function ( image ) {
						var cls = ( T.getAttribute( n, 'class' ) || '' ).split( /\s+/ ).filter( function ( c ) { return c && ! /^wp-image-\d+$/.test( c ); } );
						cls.push( 'wp-image-' + image.id );
						var map = { src: image.url, 'class': cls.join( ' ' ), srcset: null, sizes: null };
						if ( image.width && image.height ) {
							map.width = String( image.width );
							map.height = String( image.height );
						}
						if ( ! T.getAttribute( n, 'alt' ) ) map.alt = image.alt;
						ctx.setAttributes( map );
					}, { title: __( 'Replace image', TD ), button: __( 'Replace', TD ) } );
				},
				pickImage: pickImage,
				setText: function ( text ) { return run( 'setText', n, text ); },
				setInnerHtml: function ( inner ) { return run( 'setInnerHtml', n, inner ); },
				renameTag: function ( tag ) { return run( 'renameTag', n, tag ); },
				remove: function () { return run( 'remove', n ); },
				duplicate: function () { return run( 'duplicate', n ); },
				move: function ( direction ) { return run( 'move', n, direction ); },
				wrap: function ( tag, attrs ) { return run( 'wrap', n, tag, attrs ); },
				insertAfter: function ( markup ) { return run( 'insertAfter', n, markup ); },
				css: css,
				setStyles: function ( selector, mediaContext, changes, options ) {
					var next = T.setDeclarations( css, { selector: selector, context: mediaContext || '' }, changes, options );
					if ( next === css ) return true;
					return applyCss( next, { selector: selector, context: mediaContext || '', changes: changes } );
				},
				relocate: function ( targetPath, position ) {
					var r = T.relocate( tree, n, T.findByPath( tree, targetPath ), position );
					if ( r ) r.operation = 'relocate';
					return apply( r );
				},
				select: function ( nextPath ) { o.select( T.findByPath( tree, nextPath ) ); },
				editCode: function ( offset, tab ) {
					o.editCode( typeof offset === 'number' ? offset : n.openStart, tab || 'html' );
				}
			};
			return ctx;
		}

		return {
			tree: tree,
			sheet: sheet,
			apply: apply,
			applyCss: applyCss,
			insertMarkup: insertMarkup,
			run: run,
			context: context
		};
	}

	/**
	 * Renders an extension control as its own component, so a control that
	 * uses hooks keeps a stable hook order when others appear or disappear.
	 */
	function ControlHost( props ) {
		return props.def.render( props.ctx ) || null;
	}

	window.gtPbVisualContext = { ControlHost: ControlHost, create: create, nodeInfo: nodeInfo, labelFor: labelFor, pickImage: pickImage, fingerprint: fingerprint, describe: describe, hasScript: hasScript };
} )( window.wp );
