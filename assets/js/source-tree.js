/**
 * Source tree: parse a section's HTML and CSS with exact source offsets, and
 * patch the source text one node or declaration at a time.
 *
 * Every patch returns the full new source string (or null when the edit can't
 * be mapped to one safe range). Text outside the edited range is never
 * touched, so hand-written formatting, comments and PHP survive.
 *
 * @since 4.4.0
 */
( function ( root, factory ) {
	if ( typeof module === 'object' && module.exports ) {
		module.exports = factory();
	} else {
		root.gtPbSourceTree = factory();
	}
} )( typeof window !== 'undefined' ? window : this, function () {
	'use strict';

	var VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;
	// Elements whose content is text, not markup (HTML namespace only).
	var RAW = /^(script|style|textarea|title|noscript|iframe|xmp|noembed|noframes|plaintext)$/;
	// Tags an element can never be renamed to.
	var RENAME_BLOCKED = /^(plaintext|xmp|iframe|noscript|template|script|style|textarea|title|noembed|noframes|svg|math)$/;
	var INLINE = /^(a|abbr|b|bdi|bdo|br|cite|code|data|del|dfn|em|i|ins|kbd|mark|q|s|small|span|strong|sub|sup|time|u|var|wbr)$/;
	var TEXT_HOSTS = /^(h[1-6]|p|li|td|th|dt|dd|figcaption|blockquote|label|cite|summary|legend|caption|a|span|button|strong|em|b|i|small|mark|code|q|time|div|option)$/;
	// Opening one of these closes a <p> in button scope, as the HTML parser does.
	var CLOSES_P = /^(address|article|aside|blockquote|center|details|dialog|dir|div|dl|dd|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hgroup|hr|li|listing|main|menu|nav|ol|p|plaintext|pre|search|section|summary|table|ul|xmp)$/;
	// The HTML parser's "special" category.
	var SPECIAL = /^(address|applet|area|article|aside|base|basefont|bgsound|blockquote|body|br|button|caption|center|col|colgroup|dd|details|dir|div|dl|dt|embed|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hgroup|hr|html|iframe|img|input|keygen|li|link|listing|main|marquee|menu|meta|nav|noembed|noframes|noscript|object|ol|p|param|plaintext|pre|script|search|section|select|source|style|summary|table|tbody|td|template|textarea|tfoot|th|thead|title|tr|track|ul|wbr|xmp)$/;
	// HTML start tags that end SVG or MathML content.
	var BREAKOUT = /^(b|big|blockquote|body|br|center|code|dd|div|dl|dt|em|embed|h[1-6]|head|hr|i|img|li|listing|menu|meta|nobr|ol|p|pre|ruby|s|small|span|strong|strike|sub|sup|table|tt|u|ul|var)$/;
	// What PHP inside a tag becomes on the canvas: inert, and parsed the same
	// way the source tag was.
	var PHP_IN_TAG = 'pbv-php';
	var URL_ATTR = /^(href|src|action|formaction|data|poster|background|lowsrc|dynsrc|codebase|cite|longdesc|manifest|icon|archive|classid|ping|srcset|imagesrcset|to|from|values|by)$/;
	var NAMED = {
		amp: '&', AMP: '&', lt: '<', LT: '<', gt: '>', GT: '>', quot: '"', QUOT: '"', apos: "'", nbsp: '\u00a0',
		colon: ':', Tab: '\t', NewLine: '\n', lpar: '(', rpar: ')', sol: '/', bsol: '\\', period: '.', comma: ',',
		excl: '!', num: '#', dollar: '$', percnt: '%', plus: '+', equals: '=', quest: '?', commat: '@', lowbar: '_',
		grave: '`', lsqb: '[', rsqb: ']', lcub: '{', rcub: '}', verbar: '|', semi: ';', ast: '*', midast: '*'
	};

	function isWs( c ) {
		return c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';
	}

	function isLetter( c ) {
		return /^[a-zA-Z]$/.test( c );
	}

	function implicitlyClosed( open, tag ) {
		if ( open === 'option' ) return tag === 'option' || tag === 'optgroup';
		if ( open === 'optgroup' ) return tag === 'optgroup';
		if ( open === 'tr' ) return tag === 'tr';
		if ( open === 'td' || open === 'th' ) return tag === 'td' || tag === 'th' || tag === 'tr';
		return false;
	}

	function phpEnd( html, at ) {
		var e = html.indexOf( '?>', at + 2 );
		return e === -1 ? html.length : e + 2;
	}

	// Where a comment that opens at `start` ends, following the browser's
	// tokenizer (`<!-->`, `<!--->` and `--!>` all end a comment), or -1.
	function commentEnd( html, start ) {
		var p = start + 4;
		if ( html.charAt( p ) === '>' ) return p + 1;
		if ( html.charAt( p ) === '-' && html.charAt( p + 1 ) === '>' ) return p + 2;
		var a = html.indexOf( '-->', p );
		var b = html.indexOf( '--!>', p );
		if ( a === -1 && b === -1 ) return -1;
		if ( a === -1 ) return b + 4;
		if ( b === -1 ) return a + 3;
		return a < b ? a + 3 : b + 4;
	}

	/**
	 * Read one start or end tag at `start` the way the HTML tokenizer does:
	 * names end at whitespace, "/" or ">", quotes only open a value right
	 * after "=", and PHP inside the tag is one opaque run. Returns null when
	 * the input ends inside the tag (the browser drops such a tag).
	 */
	function scanTag( html, start ) {
		var n = html.length;
		var i = start + 1;
		var closing = false;
		if ( html.charAt( i ) === '/' ) {
			closing = true;
			i++;
		}
		var nameStart = i;
		while ( i < n ) {
			var ch = html.charAt( i );
			if ( isWs( ch ) || ch === '/' || ch === '>' || ( ch === '<' && html.charAt( i + 1 ) === '?' ) ) break;
			i++;
		}
		var name = html.slice( nameStart, i );
		var attrs = [];
		var php = [];
		var selfClosing = false;

		function skipPhp() {
			if ( html.charAt( i ) === '<' && html.charAt( i + 1 ) === '?' ) {
				var e = phpEnd( html, i );
				php.push( { start: i, end: e } );
				i = e;
				return true;
			}
			return false;
		}

		for ( ;; ) {
			while ( i < n ) {
				var c0 = html.charAt( i );
				if ( isWs( c0 ) ) {
					i++;
				} else if ( c0 === '/' ) {
					selfClosing = html.charAt( i + 1 ) === '>';
					i++;
				} else {
					break;
				}
			}
			if ( i >= n ) return null;
			if ( html.charAt( i ) === '>' ) {
				i++;
				break;
			}
			selfClosing = false;
			var attrStart = i;
			var first = true;
			while ( i < n ) {
				if ( skipPhp() ) {
					first = false;
					continue;
				}
				var c1 = html.charAt( i );
				if ( isWs( c1 ) || c1 === '/' || c1 === '>' || ( c1 === '=' && ! first ) ) break;
				first = false;
				i++;
			}
			var attr = { rawName: html.slice( attrStart, i ), start: attrStart, end: i, valueStart: null, valueEnd: null, hasValue: false };
			var j = i;
			while ( j < n && isWs( html.charAt( j ) ) ) j++;
			if ( html.charAt( j ) === '=' ) {
				i = j + 1;
				while ( i < n && isWs( html.charAt( i ) ) ) i++;
				if ( i >= n ) return null;
				var q = html.charAt( i );
				attr.hasValue = true;
				if ( q === '"' || q === "'" ) {
					i++;
					attr.valueStart = i;
					while ( i < n && html.charAt( i ) !== q ) {
						if ( ! skipPhp() ) i++;
					}
					if ( i >= n ) return null;
					attr.valueEnd = i;
					i++;
				} else if ( q === '>' ) {
					attr.valueStart = attr.valueEnd = i;
				} else {
					// Unquoted: quotes, "<", "=" and "`" are part of the value.
					attr.valueStart = i;
					while ( i < n && ! isWs( html.charAt( i ) ) && html.charAt( i ) !== '>' ) {
						if ( ! skipPhp() ) i++;
					}
					if ( i >= n ) return null;
					attr.valueEnd = i;
				}
				attr.end = i;
			}
			attrs.push( attr );
		}
		return { end: i, name: name, closing: closing, selfClosing: selfClosing, attrs: attrs, php: php };
	}

	function inertPhp( text ) {
		return text.replace( /<\?[\s\S]*?(?:\?>|$)/g, PHP_IN_TAG );
	}

	function toAttrs( html, scanned ) {
		return scanned.attrs.map( function ( a ) {
			var raw = a.valueStart === null ? null : html.slice( a.valueStart, a.valueEnd );
			return {
				name: inertPhp( a.rawName ).toLowerCase(),
				rawName: a.rawName,
				value: raw === null ? '' : decodeEntities( inertPhp( raw ) ),
				hasValue: a.hasValue,
				start: a.start,
				end: a.end
			};
		} );
	}

	// The end of a raw-text element: `</tag` followed by whitespace, "/" or
	// ">", then the rest of that end tag. Null when it never closes.
	function rawClose( html, tag, from ) {
		if ( tag === 'plaintext' ) return null;
		var re = new RegExp( '</' + tag + '(?=[\\t\\n\\f\\r />])', 'ig' );
		re.lastIndex = from;
		var m = re.exec( html );
		if ( ! m ) return null;
		var scanned = scanTag( html, m.index );
		return scanned ? { start: m.index, end: scanned.end, php: scanned.php } : null;
	}

	function codePoint( n ) {
		if ( ! isFinite( n ) || n === 0 || n > 0x10ffff || ( n >= 0xd800 && n <= 0xdfff ) ) return '\ufffd';
		return String.fromCodePoint( n );
	}

	// Character references as a browser decodes them in attribute values:
	// numeric ones need no ";", named ones do (except the legacy few).
	function decodeEntities( value ) {
		return String( value ).replace( /&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([a-zA-Z][a-zA-Z0-9]*);|(amp|lt|gt|quot|nbsp|AMP|LT|GT|QUOT)(?![a-zA-Z0-9=]))/g, function ( all, hex, dec, named, legacy ) {
			if ( hex !== undefined ) return codePoint( parseInt( hex, 16 ) );
			if ( dec !== undefined ) return codePoint( parseInt( dec, 10 ) );
			var key = named !== undefined ? named : legacy;
			return Object.prototype.hasOwnProperty.call( NAMED, key ) ? NAMED[ key ] : all;
		} );
	}

	function escapeAttr( value ) {
		return String( value ).replace( /&/g, '&amp;' ).replace( /"/g, '&quot;' ).replace( /</g, '&lt;' ).replace( />/g, '&gt;' );
	}

	function escapeText( value ) {
		return String( value ).replace( /&/g, '&amp;' ).replace( /</g, '&lt;' ).replace( />/g, '&gt;' );
	}

	function isIntegrationPoint( node ) {
		if ( node.ns === 'svg' ) return /^(foreignobject|desc|title)$/.test( node.tag );
		if ( node.ns === 'math' ) return /^(mi|mo|mn|ms|mtext|annotation-xml)$/.test( node.tag );
		return false;
	}

	// Whether children of this node are parsed with the HTML rules.
	function htmlContext( node ) {
		return node.type === 'root' || node.ns === 'html' || isIntegrationPoint( node );
	}

	function isRaw( node ) {
		return !! node && node.ns === 'html' && RAW.test( node.tag );
	}

	/**
	 * Parse HTML into a tree with offsets.
	 *
	 * Element: { id, type, tag, ns, openStart, openEnd, closeStart, closeEnd,
	 * attrs, children, parent, path, php }. closeStart is null when the
	 * element is void or left open (a section may open a wrapper that a later
	 * section closes). The tree also carries openTail: the offset of a
	 * comment, PHP block, tag or raw-text element that runs to the end of the
	 * input, or null.
	 */
	function parse( html ) {
		html = String( html || '' );
		var n = html.length;
		var rootNode = { type: 'root', tag: '#root', ns: 'html', children: [], path: [], elementCount: 0, openEnd: 0, closeStart: n };
		var nodes = [];
		var stack = [ rootNode ];
		var tagPhp = [];
		var openTail = null;
		var cursor = 0;
		var i = 0;

		function top() { return stack[ stack.length - 1 ]; }

		function addText( from, to ) {
			if ( to > from ) {
				top().children.push( { type: 'text', start: from, end: to, parent: top() } );
			}
		}

		function closeTop( at, end ) {
			var node = stack.pop();
			node.closeStart = at;
			node.closeEnd = end;
		}

		// Close stack[ index ] and everything above it, implicitly.
		function popTo( index, at ) {
			while ( stack.length > index ) closeTop( at, at );
		}

		function tail( at ) {
			if ( openTail === null || at < openTail ) openTail = at;
		}

		function scopeBoundary( node ) {
			return ( node.ns === 'html' && /^(applet|caption|html|table|td|th|marquee|object|template|button)$/.test( node.tag ) ) || isIntegrationPoint( node );
		}

		function special( node ) {
			return ( node.ns === 'html' && SPECIAL.test( node.tag ) ) || isIntegrationPoint( node );
		}

		// End tags the HTML parser implies before a start tag.
		function closeImplied( tag, at ) {
			var k;
			if ( CLOSES_P.test( tag ) ) {
				for ( k = stack.length - 1; k > 0; k-- ) {
					if ( stack[ k ].ns === 'html' && stack[ k ].tag === 'p' ) {
						popTo( k, at );
						break;
					}
					if ( scopeBoundary( stack[ k ] ) ) break;
				}
			}
			var item = tag === 'li' ? /^li$/ : ( tag === 'dd' || tag === 'dt' ? /^(dd|dt)$/ : null );
			if ( item ) {
				for ( k = stack.length - 1; k > 0; k-- ) {
					var node = stack[ k ];
					if ( node.ns === 'html' && item.test( node.tag ) ) {
						popTo( k, at );
						break;
					}
					if ( special( node ) && ! ( node.ns === 'html' && /^(address|div|p)$/.test( node.tag ) ) ) break;
				}
			}
			if ( /^h[1-6]$/.test( tag ) && top().ns === 'html' && /^h[1-6]$/.test( top().tag ) ) {
				closeTop( at, at );
			}
			while ( stack.length > 1 && top().ns === 'html' && implicitlyClosed( top().tag, tag ) ) {
				closeTop( at, at );
			}
		}

		while ( i < n ) {
			var lt = html.indexOf( '<', i );
			if ( lt === -1 ) break;
			var c1 = html.charAt( lt + 1 );
			var end;
			if ( html.substr( lt, 4 ) === '<!--' ) {
				end = commentEnd( html, lt );
				if ( end === -1 ) {
					end = n;
					tail( lt );
				}
				addText( cursor, lt );
				top().children.push( { type: 'comment', start: lt, end: end, parent: top() } );
				cursor = i = end;
				continue;
			}
			if ( c1 === '?' ) {
				end = html.indexOf( '?>', lt + 2 );
				if ( end === -1 ) {
					end = n;
					tail( lt );
				} else {
					end += 2;
				}
				addText( cursor, lt );
				top().children.push( { type: 'php', start: lt, end: end, parent: top() } );
				markPhp( stack );
				cursor = i = end;
				continue;
			}
			var isEnd = c1 === '/';
			var letter = isLetter( html.charAt( lt + ( isEnd ? 2 : 1 ) ) );
			if ( c1 === '!' || ( isEnd && ! letter && lt + 2 < n ) ) {
				// Doctype or bogus comment, up to the next ">". `</>` is dropped.
				end = html.indexOf( '>', lt + 2 );
				if ( end === -1 ) {
					end = n;
					tail( lt );
				} else {
					end++;
				}
				addText( cursor, lt );
				cursor = i = end;
				continue;
			}
			if ( ! letter ) {
				i = lt + 1;
				continue;
			}
			var scanned = scanTag( html, lt );
			if ( ! scanned ) {
				// The input ends inside this tag.
				tail( lt );
				i = lt + 1;
				continue;
			}
			addText( cursor, lt );
			cursor = i = scanned.end;
			Array.prototype.push.apply( tagPhp, scanned.php );
			var tag = scanned.name.toLowerCase();

			if ( scanned.closing ) {
				if ( scanned.php.length ) markPhp( stack );
				for ( var s = stack.length - 1; s > 0; s-- ) {
					if ( stack[ s ].tag === tag ) {
						while ( stack.length - 1 > s ) {
							// Elements closed implicitly end where the parent closes.
							closeTop( lt, lt );
						}
						closeTop( lt, scanned.end );
						break;
					}
				}
				continue;
			}

			if ( ! htmlContext( top() ) && ( BREAKOUT.test( tag ) || ( tag === 'font' && scanned.attrs.some( function ( a ) { return /^(color|face|size)$/i.test( a.rawName ); } ) ) ) ) {
				while ( stack.length > 1 && ! htmlContext( top() ) ) closeTop( lt, lt );
			}
			var foreign = ! htmlContext( top() );
			var ns = foreign ? top().ns : ( tag === 'svg' ? 'svg' : ( tag === 'math' ? 'math' : 'html' ) );
			if ( ! foreign ) closeImplied( tag, lt );

			var parent = top();
			var attrs = toAttrs( html, scanned );
			var element = {
				id: nodes.length,
				type: 'element',
				tag: tag,
				rawTag: scanned.name,
				ns: ns,
				openStart: lt,
				openEnd: scanned.end,
				closeStart: null,
				closeEnd: null,
				selfClosing: scanned.selfClosing,
				php: scanned.php.length > 0,
				attrs: scanned.php.length ? [] : attrs,
				allAttrs: attrs,
				children: [],
				parent: parent,
				path: parent.path.concat( parent.elementCount++ ),
				elementCount: 0
			};
			nodes.push( element );
			parent.children.push( element );
			if ( element.php ) {
				markPhp( stack );
			}

			if ( VOID.test( tag ) ) {
				continue;
			}
			if ( ns === 'html' && RAW.test( tag ) ) {
				var close = rawClose( html, tag, scanned.end );
				if ( ! close ) {
					element.children.push( { type: 'text', start: scanned.end, end: n, parent: element } );
					tail( lt );
					cursor = i = n;
					break;
				}
				Array.prototype.push.apply( tagPhp, close.php );
				element.children.push( { type: 'text', start: scanned.end, end: close.start, parent: element } );
				element.closeStart = close.start;
				element.closeEnd = close.end;
				cursor = i = close.end;
				continue;
			}
			if ( element.selfClosing && ns !== 'html' ) {
				// Self-closing syntax only closes elements inside SVG or MathML.
				element.closeStart = scanned.end;
				element.closeEnd = scanned.end;
				continue;
			}
			stack.push( element );
		}
		addText( cursor, n );

		return { html: html, root: rootNode, nodes: nodes, tagPhp: tagPhp, openTail: openTail };
	}

	function markPhp( stack ) {
		for ( var i = 1; i < stack.length; i++ ) {
			stack[ i ].containsPhp = true;
		}
	}

	function elementChildren( node ) {
		return ( node.children || [] ).filter( function ( child ) { return child.type === 'element'; } );
	}

	function findByPath( tree, path ) {
		if ( ! tree || ! Array.isArray( path ) || ! path.length ) return null;
		var node = tree.root;
		for ( var i = 0; i < path.length; i++ ) {
			node = elementChildren( node )[ path[ i ] ];
			if ( ! node ) return null;
		}
		return node;
	}

	function getAttribute( node, name ) {
		name = String( name ).toLowerCase();
		for ( var i = node.attrs.length - 1; i >= 0; i-- ) {
			if ( node.attrs[ i ].name === name ) return node.attrs[ i ].value;
		}
		return null;
	}

	function isClosed( node ) {
		return VOID.test( node.tag ) || ( node.closeStart !== null && node.closeEnd > node.closeStart ) || ( node.selfClosing && node.closeEnd === node.openEnd );
	}

	function outerRange( node ) {
		if ( VOID.test( node.tag ) || ( node.selfClosing && node.closeEnd === node.openEnd ) ) {
			return { start: node.openStart, end: node.openEnd };
		}
		if ( node.closeStart === null || node.closeEnd <= node.closeStart ) return null;
		return { start: node.openStart, end: node.closeEnd };
	}

	/**
	 * Whether the element's text can be typed on the canvas: closed, free of
	 * PHP, and holding only text and inline formatting.
	 */
	function canEditText( node ) {
		if ( ! node || node.type !== 'element' || node.php || node.containsPhp || ! TEXT_HOSTS.test( node.tag ) ) return false;
		if ( node.closeStart === null || node.closeEnd <= node.closeStart ) return false;
		var hasText = false;
		var ok = node.children.every( function ( child ) {
			if ( child.type === 'text' ) {
				hasText = true;
				return true;
			}
			if ( child.type === 'element' ) {
				return INLINE.test( child.tag ) && ! child.php && ( child.tag === 'br' || child.tag === 'wbr' || canEditText( child ) || child.children.every( function ( c ) { return c.type === 'text'; } ) );
			}
			return false;
		} );
		// A div of only inline content edits like a paragraph; a div holding
		// nothing but whitespace or blocks does not.
		return ok && ( hasText || node.children.length > 0 );
	}

	function hasElementChildren( node ) {
		return elementChildren( node ).length > 0;
	}

	// Remove characters a URL parser ignores, so hidden schemes show.
	function compactValue( value ) {
		return String( value ).replace( /[\u0000-\u0020\u007f-\u009f]/g, '' ).toLowerCase();
	}

	function scriptUrl( value ) {
		return /(^|[;,])(javascript|vbscript|livescript):/.test( compactValue( value ) );
	}

	// Attributes that could run code or navigate the editor document.
	function unsafeAttribute( node, attr ) {
		var name = attr.name;
		if ( /^on/.test( name ) || name === 'srcdoc' ) return true;
		if ( ( node.tag === 'object' && name === 'data' ) || ( node.tag === 'embed' && name === 'src' ) || ( node.tag === 'base' && name === 'href' ) ) return true;
		if ( node.tag === 'meta' && name === 'http-equiv' ) return true;
		if ( name === 'attributename' && /^on/.test( compactValue( attr.value ) ) ) return true;
		if ( URL_ATTR.test( name ) || /(^|:)href$/.test( name ) ) return scriptUrl( attr.value );
		return false;
	}

	/**
	 * A copy of the HTML with data-pbv="id" on every element, so canvas DOM
	 * nodes map straight back to source nodes. Event handlers, script URLs,
	 * srcdoc, plugin sources and <base href> are neutralised in the copy, and
	 * PHP never reaches the canvas; the source is untouched.
	 */
	function annotate( tree ) {
		var edits = [];
		var blocked = 0;
		var cut = [];
		tree.nodes.forEach( function ( node ) {
			( node.allAttrs || node.attrs ).forEach( function ( attr ) {
				if ( unsafeAttribute( node, attr ) ) {
					edits.push( { start: attr.start, end: attr.end, text: 'data-pbv-blocked-' + ( blocked++ ) } );
					cut.push( attr );
				}
			} );
			if ( ! node.php && ! isInsideRaw( node ) ) {
				var at = node.openEnd - ( node.selfClosing ? 2 : 1 );
				edits.push( { start: at, end: at, text: ' data-pbv="' + node.id + '"' } );
			}
		} );
		( tree.tagPhp || [] ).forEach( function ( range ) {
			var inside = cut.some( function ( a ) { return range.start >= a.start && range.end <= a.end; } );
			if ( ! inside ) edits.push( { start: range.start, end: range.end, text: PHP_IN_TAG } );
		} );
		var html = applyEdits( tree.html, edits );
		// PHP never runs on the canvas; show it as an inert marker.
		return html.replace( /<\?[\s\S]*?(?:\?>|$)/g, '<span class="pbv-php" data-pbv-php>PHP</span>' );
	}

	function isInsideRaw( node ) {
		for ( var p = node.parent; p && p.type === 'element'; p = p.parent ) {
			if ( isRaw( p ) || p.tag === 'template' ) return true;
		}
		return false;
	}

	// Whether PHP sits in the source between two offsets.
	function phpBetween( html, from, to ) {
		return from < to && html.slice( from, to ).indexOf( '<?' ) !== -1;
	}

	function lineBounds( html, range ) {
		var lineStart = html.lastIndexOf( '\n', range.start - 1 ) + 1;
		var before = html.slice( lineStart, range.start );
		var lineEnd = html.indexOf( '\n', range.end );
		if ( lineEnd === -1 ) lineEnd = html.length;
		var after = html.slice( range.end, lineEnd );
		var ownLine = /^[ \t]*$/.test( before ) && /^[ \t\r]*$/.test( after );
		return { ownLine: ownLine, lineStart: lineStart, lineEnd: lineEnd, indent: ownLine ? before : '' };
	}

	// Indent every line after the first, so inserted markup lines up.
	function reindent( markup, indent ) {
		return indent ? markup.replace( /\n/g, '\n' + indent ) : markup;
	}

	function result( html, path ) {
		return { html: html, path: path };
	}

	// Elements that an implied end tag closes the same way.
	function closeGroup( tag ) {
		if ( tag === 'li' ) return 'li';
		if ( tag === 'dt' || tag === 'dd' ) return 'dl';
		if ( tag === 'td' || tag === 'th' ) return 'cell';
		if ( tag === 'option' || tag === 'tr' || tag === 'p' ) return tag;
		return null;
	}

	// Path of the first element that opens inside [from, to) of new HTML.
	function insertedPath( html, from, to ) {
		var found = null;
		parse( html ).nodes.forEach( function ( n ) {
			if ( n.openStart >= from && n.openStart < to && ( ! found || n.openStart < found.openStart ) ) found = n;
		} );
		return found ? found.path : null;
	}

	var patch = {
		setText: function ( tree, node, text ) {
			if ( ! canEditText( node ) || hasElementChildren( node ) ) return null;
			var current = tree.html.slice( node.openEnd, node.closeStart );
			// Keep the authored whitespace around the text.
			var lead = /^\s*/.exec( current )[ 0 ];
			var trail = /\s*$/.exec( current.slice( lead.length ) )[ 0 ];
			var body = escapeText( text ).replace( /\u00a0/g, '&nbsp;' );
			return result( tree.html.slice( 0, node.openEnd ) + ( text === '' ? '' : lead + body + trail ) + tree.html.slice( node.closeStart ), node.path );
		},

		setInnerHtml: function ( tree, node, inner ) {
			if ( ! node || node.php || node.containsPhp || node.closeStart === null || node.closeEnd <= node.closeStart ) return null;
			return result( tree.html.slice( 0, node.openEnd ) + inner + tree.html.slice( node.closeStart ), node.path );
		},

		setAttribute: function ( tree, node, name, value ) {
			if ( ! node || node.php || ! /^[a-zA-Z_:@][a-zA-Z0-9_:.@-]*$/.test( String( name ) ) ) return null;
			var lower = String( name ).toLowerCase();
			if ( /^on/.test( lower ) ) return null;
			var html = tree.html;
			var existing = node.attrs.filter( function ( a ) { return a.name === lower; } );
			var text = value === null || value === undefined ? '' : ( value === true ? name : name + '="' + escapeAttr( value ) + '"' );
			if ( existing.length ) {
				// Replace the last occurrence (the one a browser keeps is the
				// first, but duplicates are rare; rewrite all of them).
				for ( var i = existing.length - 1; i >= 0; i-- ) {
					var a = existing[ i ];
					var from = a.start;
					var keep = i === 0 ? text : '';
					if ( keep === '' ) {
						// Also remove the whitespace before the attribute.
						while ( from > node.openStart && /\s/.test( html.charAt( from - 1 ) ) ) from--;
					}
					html = html.slice( 0, from ) + keep + html.slice( a.end );
				}
				return result( html, node.path );
			}
			if ( text === '' ) return result( html, node.path );
			var at = node.openEnd - ( node.selfClosing ? 2 : 1 );
			while ( at > node.openStart && /\s/.test( html.charAt( at - 1 ) ) ) at--;
			return result( html.slice( 0, at ) + ' ' + text + html.slice( at ), node.path );
		},

		renameTag: function ( tree, node, tag ) {
			tag = String( tag || '' ).toLowerCase();
			if ( ! node || node.php || ! /^[a-z][a-z0-9-]*$/.test( tag ) || RENAME_BLOCKED.test( tag ) || RAW.test( node.tag ) || /^(svg|math)$/.test( node.tag ) ) return null;
			var wasVoid = VOID.test( node.tag );
			var nowVoid = VOID.test( tag );
			var html = tree.html;
			var open = html.slice( node.openStart, node.openEnd );
			var newOpen = '<' + tag + open.slice( 1 + node.rawTag.length );
			var selfClosed = node.selfClosing && node.closeEnd === node.openEnd;
			if ( ! wasVoid && ! selfClosed && ( node.closeStart === null || node.closeEnd <= node.closeStart ) ) {
				// No closing tag of its own: left open, or closed by what
				// follows. Only a tag closed the same way keeps the structure.
				var group = closeGroup( node.tag );
				if ( node.closeStart === null || ! group || group !== closeGroup( tag ) ) return null;
				return result( html.slice( 0, node.openStart ) + newOpen + html.slice( node.openEnd ), node.path );
			}
			if ( wasVoid && ! nowVoid ) {
				newOpen = newOpen.replace( /\s*\/>$/, '>' );
				return result( html.slice( 0, node.openStart ) + newOpen + '</' + tag + '>' + html.slice( node.openEnd ), node.path );
			}
			if ( nowVoid && ! wasVoid ) {
				if ( node.closeStart === null || html.slice( node.openEnd, node.closeStart ).trim() !== '' ) return null;
				return result( html.slice( 0, node.openStart ) + newOpen + html.slice( node.closeEnd ), node.path );
			}
			if ( selfClosed ) {
				return result( html.slice( 0, node.openStart ) + newOpen + html.slice( node.openEnd ), node.path );
			}
			return result(
				html.slice( 0, node.openStart ) + newOpen + html.slice( node.openEnd, node.closeStart ) + '</' + tag + '>' + html.slice( node.closeEnd ),
				node.path
			);
		},

		remove: function ( tree, node ) {
			var range = node && ! node.php && outerRange( node );
			if ( ! range ) return null;
			var html = tree.html;
			var line = lineBounds( html, range );
			var from = range.start;
			var to = range.end;
			if ( line.ownLine ) {
				from = line.lineStart;
				to = line.lineEnd < html.length ? line.lineEnd + 1 : line.lineEnd;
			}
			var siblings = elementChildren( node.parent );
			var index = siblings.indexOf( node );
			var nextPath = null;
			if ( siblings.length > 1 ) {
				nextPath = node.parent.path.concat( Math.min( index, siblings.length - 2 ) );
			} else if ( node.parent.type === 'element' ) {
				nextPath = node.parent.path;
			}
			return result( html.slice( 0, from ) + html.slice( to ), nextPath );
		},

		duplicate: function ( tree, node ) {
			var range = node && ! node.php && outerRange( node );
			if ( ! range ) return null;
			var html = tree.html;
			var outer = html.slice( range.start, range.end );
			var line = lineBounds( html, range );
			var insert = line.ownLine ? '\n' + line.indent + outer : outer;
			var path = node.path.slice();
			path[ path.length - 1 ]++;
			return result( html.slice( 0, range.end ) + insert + html.slice( range.end ), path );
		},

		move: function ( tree, node, direction ) {
			if ( ! node || node.php ) return null;
			var siblings = elementChildren( node.parent );
			var index = siblings.indexOf( node );
			var other = siblings[ index + ( direction < 0 ? -1 : 1 ) ];
			if ( ! other || other.php ) return null;
			var first = direction < 0 ? other : node;
			var second = direction < 0 ? node : other;
			var a = outerRange( first );
			var b = outerRange( second );
			if ( ! a || ! b ) return null;
			var html = tree.html;
			// PHP between the two would change what it gates.
			if ( phpBetween( html, a.end, b.start ) ) return null;
			var swapped = html.slice( 0, a.start ) + html.slice( b.start, b.end ) + html.slice( a.end, b.start ) + html.slice( a.start, a.end ) + html.slice( b.end );
			var path = node.path.slice();
			path[ path.length - 1 ] += direction < 0 ? -1 : 1;
			return result( swapped, path );
		},

		wrap: function ( tree, node, tag, attributes ) {
			var range = node && ! node.php && outerRange( node );
			tag = String( tag || 'div' ).toLowerCase();
			if ( ! range || ! /^[a-z][a-z0-9-]*$/.test( tag ) || VOID.test( tag ) ) return null;
			var attrText = '';
			Object.keys( attributes || {} ).forEach( function ( key ) {
				if ( /^[a-zA-Z_:@][a-zA-Z0-9_:.@-]*$/.test( key ) && ! /^on/i.test( key ) ) {
					attrText += ' ' + key + '="' + escapeAttr( attributes[ key ] ) + '"';
				}
			} );
			var html = tree.html;
			return result(
				html.slice( 0, range.start ) + '<' + tag + attrText + '>' + html.slice( range.start, range.end ) + '</' + tag + '>' + html.slice( range.end ),
				node.path
			);
		},

		// Append markup as the last child of an element, one level in.
		insertInside: function ( tree, node, markup ) {
			if ( ! node || node.php || typeof markup !== 'string' || VOID.test( node.tag ) || isRaw( node ) || node.closeStart === null || node.closeEnd <= node.closeStart ) return null;
			var html = tree.html;
			var at = node.closeStart;
			var lineStart = html.lastIndexOf( '\n', at - 1 ) + 1;
			var insert = markup;
			var insertAt = at;
			if ( /^[ \t]*$/.test( html.slice( lineStart, at ) ) && lineStart > 0 && lineStart > node.openEnd ) {
				var indent = html.slice( lineStart, at );
				insertAt = lineStart - 1;
				insert = '\n' + indent + indentUnit( html ) + reindent( markup, indent + indentUnit( html ) );
			}
			var next = html.slice( 0, insertAt ) + insert + html.slice( insertAt );
			return result( next, node.path.concat( elementChildren( node ).length ) );
		},

		// Append markup at the end of the section. When the source ends
		// inside an unterminated comment, PHP block, tag or raw-text
		// element, the markup goes before it instead.
		append: function ( tree, markup ) {
			if ( typeof markup !== 'string' ) return null;
			var html = tree.html;
			var cut = typeof tree.openTail === 'number' ? tree.openTail : html.length;
			var head = html.slice( 0, cut ).replace( /\s+$/, '' );
			var rest = html.slice( cut );
			var insertAt = head === '' ? 0 : head.length + 1;
			var next = ( head === '' ? '' : head + '\n' ) + markup + ( rest ? '\n' + rest : ( /\n$/.test( html ) ? '\n' : '' ) );
			return result( next, insertedPath( next, insertAt, insertAt + markup.length ) );
		},

		insertAfter: function ( tree, node, markup ) {
			var range = node && ! node.php && outerRange( node );
			if ( ! range || typeof markup !== 'string' ) return null;
			var html = tree.html;
			var line = lineBounds( html, range );
			var insert = line.ownLine ? '\n' + line.indent + reindent( markup, line.indent ) : markup;
			var path = node.path.slice();
			path[ path.length - 1 ]++;
			return result( html.slice( 0, range.end ) + insert + html.slice( range.end ), path );
		}
	};

	// From just after "{" to the index of its matching "}" (or limit).
	function cssBlockEnd( css, from, limit ) {
		var depth = 1;
		var quote = null;
		for ( var j = from; j < limit; j++ ) {
			var c = css.charAt( j );
			if ( quote ) {
				if ( c === '\\' ) j++;
				else if ( c === quote ) quote = null;
				continue;
			}
			if ( c === '"' || c === "'" ) quote = c;
			else if ( c === '/' && css.charAt( j + 1 ) === '*' ) {
				var e = css.indexOf( '*/', j + 2 );
				j = e === -1 ? limit : e + 1;
			} else if ( c === '{' ) depth++;
			else if ( c === '}' && --depth === 0 ) return j;
		}
		return limit;
	}

	// Call onBlock for every "prelude { ... }" item between from and to.
	// Declarations and stray text are skipped. Parentheses count only in
	// rule bodies, where url(a;b) is common.
	function cssItems( css, from, to, parens, onBlock ) {
		var i = from;
		while ( i < to ) {
			var c = css.charAt( i );
			if ( /\s/.test( c ) ) {
				i++;
				continue;
			}
			if ( c === '/' && css.charAt( i + 1 ) === '*' ) {
				var e = css.indexOf( '*/', i + 2 );
				i = e === -1 ? to : e + 2;
				continue;
			}
			var start = i;
			var quote = null;
			var depth = 0;
			while ( i < to ) {
				c = css.charAt( i );
				if ( quote ) {
					if ( c === '\\' ) i++;
					else if ( c === quote ) quote = null;
				} else if ( c === '"' || c === "'" ) quote = c;
				else if ( c === '/' && css.charAt( i + 1 ) === '*' ) {
					var e2 = css.indexOf( '*/', i + 2 );
					i = e2 === -1 ? to : e2 + 1;
				} else if ( parens && c === '(' ) depth++;
				else if ( parens && c === ')' ) {
					if ( depth > 0 ) depth--;
				} else if ( depth === 0 && ( c === '{' || c === ';' || c === '}' ) ) break;
				i++;
			}
			if ( i >= to || css.charAt( i ) !== '{' ) {
				i++;
				continue;
			}
			var bodyStart = i + 1;
			var close = cssBlockEnd( css, bodyStart, to );
			var after = Math.min( close + 1, to );
			onBlock( { start: start, prelude: css.slice( start, i ), bodyStart: bodyStart, close: close, after: after } );
			i = after;
		}
	}

	// A nested selector with its parent resolved: `&` stands for the parent,
	// and a selector without `&` is a descendant of it.
	function resolveNested( parent, selector ) {
		var holder = splitSelectors( parent ).length > 1 ? ':is(' + parent + ')' : parent;
		return splitSelectors( selector ).map( function ( part ) {
			return part.indexOf( '&' ) !== -1 ? part.replace( /&/g, holder ) : holder + ' ' + part;
		} ).join( ', ' );
	}

	/**
	 * Parse CSS into style rules with offsets and their at-rule context.
	 * Rule: { selector, selectorStart, selectorEnd, bodyStart, bodyEnd, end,
	 * context: [ '@media (max-width: 767px)', ... ], declarations }.
	 * Nested rules (CSS nesting) are listed after their parent with
	 * nested: true and their selector resolved; the parent gets
	 * firstNestedStart, the offset of its first nested rule.
	 */
	function parseCss( css ) {
		css = String( css || '' );
		var rules = [];
		var blocks = [];

		function addRule( b, selector, context, nested ) {
			var rule = {
				selector: selector,
				selectorStart: b.start,
				selectorEnd: b.start + css.slice( b.start, b.bodyStart - 1 ).replace( /\s+$/, '' ).length,
				bodyStart: b.bodyStart,
				bodyEnd: b.close,
				end: b.after,
				context: context,
				declarations: parseDeclarations( css, b.bodyStart, b.close )
			};
			if ( nested ) rule.nested = true;
			rules.push( rule );
			cssItems( css, rule.bodyStart, rule.bodyEnd, true, function ( inner ) {
				var prelude = inner.prelude.trim();
				// A custom property may hold a {} block; it is not a rule.
				if ( ! prelude || /^--/.test( prelude ) ) return;
				if ( rule.firstNestedStart === undefined ) rule.firstNestedStart = inner.start;
				if ( prelude.charAt( 0 ) === '@' ) {
					if ( /^@(media|supports|container|layer)\b/i.test( prelude ) ) {
						addRule( inner, selector, context.concat( prelude.replace( /\s+/g, ' ' ) ), true );
					}
					return;
				}
				addRule( inner, resolveNested( selector, prelude.replace( /\s+/g, ' ' ) ), context, true );
			} );
		}

		function walk( from, to, context ) {
			cssItems( css, from, to, false, function ( b ) {
				var prelude = b.prelude.trim();
				if ( prelude.charAt( 0 ) === '@' ) {
					var name = prelude.replace( /\s+/g, ' ' );
					blocks.push( { prelude: name, start: b.start, bodyStart: b.bodyStart, bodyEnd: b.close, end: b.after, context: context } );
					if ( /^@(media|supports|container|layer|document)\b/i.test( prelude ) ) {
						walk( b.bodyStart, b.close, context.concat( name ) );
					}
				} else if ( prelude ) {
					addRule( b, prelude.replace( /\s+/g, ' ' ), context, false );
				}
			} );
		}

		walk( 0, css.length, [] );
		return { css: css, rules: rules, blocks: blocks };
	}

	function stripComments( text ) {
		return text.replace( /("(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*')|\/\*[\s\S]*?(?:\*\/|$)/g, function ( all, quoted ) {
			return quoted || ' ';
		} );
	}

	// Declarations directly in a rule body; nested rules are skipped.
	function parseDeclarations( css, from, to ) {
		var out = [];
		var i = from;
		while ( i < to ) {
			var start = i;
			var quote = null;
			var depth = 0;
			var nested = false;
			while ( i < to ) {
				var c = css.charAt( i );
				if ( quote ) {
					if ( c === '\\' ) i++;
					else if ( c === quote ) quote = null;
				} else if ( c === '"' || c === "'" ) quote = c;
				else if ( c === '(' ) depth++;
				else if ( c === ')' ) depth--;
				else if ( c === '/' && css.charAt( i + 1 ) === '*' ) {
					var e = css.indexOf( '*/', i + 2 );
					i = e === -1 ? to : e + 1;
				} else if ( c === '{' && depth <= 0 ) {
					nested = true;
					i = cssBlockEnd( css, i + 1, to );
					break;
				} else if ( c === ';' && depth <= 0 ) break;
				i++;
			}
			if ( ! nested ) {
				var stop = Math.min( i, to );
				var text = css.slice( start, stop );
				var m = /^(\s*(?:\/\*[\s\S]*?\*\/\s*)*)([-a-zA-Z0-9_]+)\s*:([\s\S]*)$/.exec( text );
				if ( m ) {
					var value = stripComments( m[ 3 ] ).trim();
					var important = /!\s*important$/i.test( value );
					out.push( {
						property: m[ 2 ].toLowerCase(),
						value: value.replace( /\s*!\s*important$/i, '' ),
						important: important,
						start: start + m[ 1 ].length,
						// Through the ";", or to the last character when
						// there is none, so trailing space stays put.
						end: stop < to ? stop + 1 : start + text.replace( /\s+$/, '' ).length
					} );
				}
			}
			i++;
		}
		return out;
	}

	function splitSelectors( selector ) {
		var parts = [];
		var depth = 0;
		var current = '';
		for ( var i = 0; i < selector.length; i++ ) {
			var c = selector.charAt( i );
			if ( c === '(' || c === '[' ) depth++;
			else if ( c === ')' || c === ']' ) depth--;
			if ( c === ',' && depth === 0 ) {
				parts.push( current.trim() );
				current = '';
			} else {
				current += c;
			}
		}
		if ( current.trim() ) parts.push( current.trim() );
		return parts;
	}

	// The part of a selector that can be tested with Element.matches(): drop
	// pseudo-elements and interaction states so `.btn:hover::after` still
	// reports as a rule for `.btn`. Longer names are tried first, and a name
	// must end there, so `:focus-visible` never leaves `-visible` behind.
	function matchableSelector( selector ) {
		return selector
			.replace( /::[a-zA-Z-]+(?:\([^)]*\))?/g, '' )
			.replace( /:(before|after|first-line|first-letter)(?![\w-])/gi, '' )
			.replace( /:(hover|focus-visible|focus-within|focus|active|visited|target|checked)(?![\w-])/gi, '' )
			.trim() || '*';
	}

	/**
	 * Rules whose selector matches a DOM element. Each result is
	 * { rule, selector } where selector is the matching part of the list.
	 */
	function rulesForElement( sheet, element ) {
		var out = [];
		if ( ! sheet || ! element || typeof element.matches !== 'function' ) return out;
		sheet.rules.forEach( function ( rule ) {
			splitSelectors( rule.selector ).some( function ( part ) {
				try {
					if ( element.matches( matchableSelector( part ) ) ) {
						out.push( { rule: rule, selector: part } );
						return true;
					}
				} catch ( e ) {}
				return false;
			} );
		} );
		return out;
	}

	// ---- CSS writing ---------------------------------------------------

	function normalizeSelector( selector ) {
		return String( selector || '' ).replace( /\s+/g, ' ' ).replace( /\s*([>+~,])\s*/g, '$1' ).trim();
	}

	function normalizeContext( context ) {
		var list = Array.isArray( context ) ? context : ( context ? [ context ] : [] );
		return list.map( function ( c ) { return String( c ).toLowerCase().replace( /\s+/g, '' ); } ).join( '|' );
	}

	function maxWidth( prelude ) {
		var m = /max-width\s*:\s*(\d+(?:\.\d+)?)px/i.exec( prelude || '' );
		return m ? parseFloat( m[ 1 ] ) : null;
	}

	function indentUnit( css ) {
		var m = /\n([ \t]+)\S/.exec( css );
		if ( ! m ) return '\t';
		return m[ 1 ].charAt( 0 ) === '\t' ? '\t' : m[ 1 ].slice( 0, Math.min( m[ 1 ].length, 4 ) );
	}

	function findRules( sheet, selector, context ) {
		var sel = normalizeSelector( selector );
		var ctx = normalizeContext( context );
		return sheet.rules.filter( function ( rule ) {
			return normalizeSelector( rule.selector ) === sel && normalizeContext( rule.context ) === ctx;
		} );
	}

	/**
	 * Declarations that apply for a selector in one context: later rules and
	 * later declarations win, as in the cascade, except that a plain
	 * declaration never beats an earlier !important one. Returns
	 * { property: { value, important } }.
	 */
	function readDeclarations( sheet, selector, context ) {
		var out = {};
		findRules( sheet, selector, context ).forEach( function ( rule ) {
			rule.declarations.forEach( function ( d ) {
				var prev = out[ d.property ];
				if ( prev && prev.important && ! d.important ) return;
				out[ d.property ] = { value: d.value, important: d.important };
			} );
		} );
		return out;
	}

	// Quotes and parentheses (and brackets, for selectors) must pair up, and
	// a backslash must escape something.
	function balanced( text, brackets ) {
		var parens = 0;
		var square = 0;
		var quote = null;
		for ( var i = 0; i < text.length; i++ ) {
			var c = text.charAt( i );
			if ( c === '\\' ) {
				if ( i + 1 >= text.length ) return false;
				i++;
				continue;
			}
			if ( quote ) {
				if ( c === quote ) quote = null;
				else if ( c === '\n' ) return false;
				continue;
			}
			if ( c === '"' || c === "'" ) quote = c;
			else if ( c === '(' ) parens++;
			else if ( c === ')' && --parens < 0 ) return false;
			else if ( brackets && c === '[' ) square++;
			else if ( brackets && c === ']' && --square < 0 ) return false;
		}
		return ! quote && parens === 0 && square === 0;
	}

	function validValue( value ) {
		return typeof value === 'string' && ! /[{};<>]|\/\*|\*\//.test( value ) && value.length <= 400 && balanced( value, false );
	}

	function hasValue( value ) {
		return value !== null && value !== undefined && value !== '';
	}

	function majority( yes, no, fallback ) {
		return yes === no ? fallback : yes > no;
	}

	/**
	 * How the stylesheet is written, so new rules match it: one-line or
	 * multi-line rules, spacing around "{" and ":", and how @media blocks are
	 * laid out. CSS with no rules gets the multi-line default.
	 */
	function detectStyle( css, sheet ) {
		var count = { multi: 0, single: 0, selSpace: 0, selTight: 0, colonSpace: 0, colonTight: 0, braceSpace: 0, braceTight: 0, sepSpace: 0, sepTight: 0, semi: 0, noSemi: 0, blockMulti: 0, blockSingle: 0, atSpace: 0, atTight: 0, blockBraceSpace: 0, blockBraceTight: 0 };
		sheet.rules.forEach( function ( r ) {
			if ( ! r.declarations.length ) return;
			var body = css.slice( r.bodyStart, r.bodyEnd );
			if ( css.charAt( r.selectorStart ) !== '@' ) {
				count[ r.selectorEnd < r.bodyStart - 1 ? 'selSpace' : 'selTight' ]++;
			}
			r.declarations.forEach( function ( d, k ) {
				var m = /^[-\w]+\s*:(\s*)/.exec( css.slice( d.start, d.end ) );
				if ( m ) count[ m[ 1 ] ? 'colonSpace' : 'colonTight' ]++;
				if ( k > 0 && body.indexOf( '\n' ) === -1 ) {
					count[ css.slice( r.declarations[ k - 1 ].end, d.start ) ? 'sepSpace' : 'sepTight' ]++;
				}
			} );
			if ( body.indexOf( '\n' ) !== -1 ) {
				count.multi++;
				return;
			}
			count.single++;
			count[ /^\s/.test( body ) ? 'braceSpace' : 'braceTight' ]++;
			var last = r.declarations[ r.declarations.length - 1 ];
			count[ /;$/.test( css.slice( last.start, last.end ) ) ? 'semi' : 'noSemi' ]++;
		} );
		sheet.blocks.forEach( function ( b ) {
			var body = css.slice( b.bodyStart, b.bodyEnd );
			if ( body.trim() === '' || ! /^@(media|supports|container|layer)\b/i.test( b.prelude ) ) return;
			count[ body.indexOf( '\n' ) !== -1 ? 'blockMulti' : 'blockSingle' ]++;
			count[ /\s$/.test( css.slice( b.start, b.bodyStart - 1 ) ) ? 'atSpace' : 'atTight' ]++;
			if ( body.indexOf( '\n' ) === -1 ) count[ /^\s/.test( body ) ? 'blockBraceSpace' : 'blockBraceTight' ]++;
		} );
		var selSpace = majority( count.selSpace, count.selTight, true );
		var brace = majority( count.braceSpace, count.braceTight, true );
		return {
			unit: indentUnit( css ),
			multiline: majority( count.multi, count.single, true ),
			selSpace: selSpace ? ' ' : '',
			colon: majority( count.colonSpace, count.colonTight, true ) ? ' ' : '',
			brace: brace ? ' ' : '',
			// Rules with one declaration show no separator; tight braces
			// suggest tight separators.
			declSep: majority( count.sepSpace, count.sepTight, brace ) ? ' ' : '',
			trailingSemi: majority( count.semi, count.noSemi, true ),
			blockMultiline: majority( count.blockMulti, count.blockSingle, true ),
			atSpace: majority( count.atSpace, count.atTight, selSpace ) ? ' ' : '',
			blockBrace: majority( count.blockBraceSpace, count.blockBraceTight, false ) ? ' ' : ''
		};
	}

	// A new rule in the sheet's style. pairs: [ [ property, value ], ... ].
	function formatRule( selector, pairs, style, indent ) {
		var decls = pairs.map( function ( p ) { return p[ 0 ] + ':' + style.colon + p[ 1 ]; } );
		if ( style.multiline ) {
			return indent + selector + style.selSpace + '{\n' + decls.map( function ( d ) { return indent + style.unit + d + ';'; } ).join( '\n' ) + '\n' + indent + '}';
		}
		return indent + selector + style.selSpace + '{' + style.brace + decls.join( ';' + style.declSep ) + ( style.trailingSemi ? ';' : '' ) + style.brace + '}';
	}

	// A rule wrapped in at-rule blocks, outermost first.
	function formatNested( context, selector, pairs, style, indent ) {
		if ( ! context.length ) return formatRule( selector, pairs, style, indent );
		var rest = context.slice( 1 );
		if ( style.blockMultiline ) {
			return indent + context[ 0 ] + style.atSpace + '{\n' + formatNested( rest, selector, pairs, style, indent + style.unit ) + '\n' + indent + '}';
		}
		return indent + context[ 0 ] + style.atSpace + '{' + style.blockBrace + formatNested( rest, selector, pairs, style, '' ) + style.blockBrace + '}';
	}

	function lineIndent( css, at ) {
		var lineStart = css.lastIndexOf( '\n', at - 1 ) + 1;
		return /^[ \t]*/.exec( css.slice( lineStart, at ) )[ 0 ];
	}

	// Add a rule (inside the remaining context levels) at the end of a block.
	function intoBlock( css, block, context, selector, pairs, style ) {
		var inner = css.slice( block.bodyStart, block.bodyEnd );
		var lastInner = inner.replace( /\s+$/, '' );
		var at = block.bodyStart + lastInner.length;
		var empty = lastInner.trim() === '';
		var multiline = empty ? style.blockMultiline : inner.indexOf( '\n' ) !== -1;
		if ( multiline ) {
			var blockIndent = lineIndent( css, block.start );
			var m = /\n([ \t]*)\S/.exec( inner );
			var indent = m ? m[ 1 ] : blockIndent + style.unit;
			var text = '\n' + formatNested( context, selector, pairs, style, indent );
			return css.slice( 0, at ) + text + ( empty ? '\n' + blockIndent : '' ) + css.slice( at );
		}
		var lead = empty ? style.blockBrace : /^\s*/.exec( inner )[ 0 ];
		var flat = { unit: style.unit, multiline: false, selSpace: style.selSpace, colon: style.colon, brace: style.brace, declSep: style.declSep, trailingSemi: style.trailingSemi, blockMultiline: false, atSpace: style.atSpace, blockBrace: style.blockBrace };
		return css.slice( 0, at ) + lead + formatNested( context, selector, pairs, style.multiline ? flat : style, '' ) + ( empty ? style.blockBrace : '' ) + css.slice( at );
	}

	// The top-level rule or block that contains an offset.
	function topLevelEnd( sheet, at ) {
		var end = at;
		sheet.blocks.concat( sheet.rules ).forEach( function ( item ) {
			var start = item.start !== undefined && item.selectorStart === undefined ? item.start : item.selectorStart;
			if ( ! item.context.length && ! item.nested && start <= at && item.end > end ) end = item.end;
		} );
		return end;
	}

	/**
	 * Set or remove declarations for a selector in a context. values maps a
	 * property to a value, or to null / '' to remove it. Edits the last
	 * matching rule in place; creates the rule (and its at-rule blocks) when
	 * none exists, in the sheet's own formatting and where it wins the
	 * cascade. Returns the new CSS, or null when a value is unsafe.
	 */
	function setDeclarations( css, target, values, options ) {
		// exact: write values as given. Otherwise an existing !important is
		// kept when a control without an !important toggle changes the value.
		var exact = !! ( options && options.exact );
		css = String( css || '' );
		target = target || {};
		var props = Object.keys( values || {} ).filter( function ( p ) { return /^-{0,2}[a-zA-Z][a-zA-Z0-9-]*$/.test( p ); } );
		for ( var v = 0; v < props.length; v++ ) {
			var val = values[ props[ v ] ];
			if ( hasValue( val ) && ! validValue( String( val ) ) ) return null;
		}
		var selector = String( target.selector || '' ).trim();
		if ( ! selector || /[{};<>]|\/\*|\*\//.test( selector ) || ! balanced( selector, true ) ) return null;
		var context = ( target.context ? ( Array.isArray( target.context ) ? target.context : [ target.context ] ) : [] )
			.map( function ( c ) { return String( c || '' ).trim(); } )
			.filter( Boolean );
		for ( var c = 0; c < context.length; c++ ) {
			if ( ! /^@[a-zA-Z-]+/.test( context[ c ] ) || /[{};<>]|\/\*|\*\//.test( context[ c ] ) || ! balanced( context[ c ], true ) ) return null;
		}
		var sheet = parseCss( css );
		var rules = findRules( sheet, selector, context );
		var style = detectStyle( css, sheet );

		if ( rules.length ) {
			return editRules( css, sheet, rules, props, values, exact, style );
		}

		var pairs = props.filter( function ( p ) { return hasValue( values[ p ] ); } ).map( function ( p ) { return [ p, String( values[ p ] ) ]; } );
		if ( ! pairs.length ) return css;

		var topBlocks = sheet.blocks.filter( function ( b ) { return ! b.context.length; } );
		if ( ! context.length ) {
			var ruleText = formatRule( selector, pairs, style, '' );
			// Base rules go before the first @media block so responsive rules
			// keep overriding them.
			var firstMedia = topBlocks.filter( function ( b ) { return /^@media\b/i.test( b.prelude ); } )[ 0 ];
			if ( firstMedia ) {
				return css.slice( 0, firstMedia.start ) + ruleText + '\n' + css.slice( firstMedia.start );
			}
			return appendBlock( css, ruleText );
		}

		if ( context.length > 1 ) {
			// Reuse the deepest chain of blocks that already exists, and
			// build the missing levels inside it.
			for ( var depth = context.length; depth >= 1; depth-- ) {
				var outer = normalizeContext( context.slice( 0, depth - 1 ) );
				var self = normalizeContext( [ context[ depth - 1 ] ] );
				var host = sheet.blocks.filter( function ( b ) {
					return normalizeContext( b.context ) === outer && normalizeContext( [ b.prelude ] ) === self;
				} ).pop();
				if ( host ) return intoBlock( css, host, context.slice( depth ), selector, pairs, style );
			}
			return appendBlock( css, formatNested( context, selector, pairs, style, '' ) );
		}

		// One level, such as a breakpoint. It must come after the last base
		// rule for the selector, or that rule would override it.
		var prelude = context[ 0 ];
		var sel = normalizeSelector( selector );
		var lastBase = sheet.rules.filter( function ( r ) { return ! r.context.length && normalizeSelector( r.selector ) === sel; } ).pop();
		var minPos = lastBase ? topLevelEnd( sheet, lastBase.selectorStart ) : 0;
		var block = topBlocks.filter( function ( b ) { return normalizeContext( [ b.prelude ] ) === normalizeContext( [ prelude ] ); } ).pop();
		if ( block && block.start >= minPos ) {
			return intoBlock( css, block, [], selector, pairs, style );
		}
		var mediaText = formatNested( context, selector, pairs, style, '' );
		// Wider breakpoints first: insert before the first narrower block.
		var width = maxWidth( prelude );
		if ( width !== null ) {
			var narrower = topBlocks.filter( function ( b ) {
				var w = maxWidth( b.prelude );
				return b.start >= minPos && /^@media\b/i.test( b.prelude ) && w !== null && w < width;
			} )[ 0 ];
			if ( narrower ) {
				return css.slice( 0, narrower.start ) + mediaText + '\n' + css.slice( narrower.start );
			}
		}
		return appendBlock( css, mediaText );
	}

	// Edit existing rules in place: rewrite the last declaration of each
	// property in the last rule, remove the other copies, and add new
	// properties in the rule's own style.
	function editRules( css, sheet, rules, props, values, exact, style ) {
		var rule = rules[ rules.length - 1 ];
		var edits = [];
		var additions = [];
		var emptied = [];
		props.forEach( function ( prop ) {
			var value = values[ prop ];
			var lower = prop.toLowerCase();
			// Every matching declaration in every matching rule is
			// rewritten, so no earlier copy survives to compete.
			var found = false;
			rules.forEach( function ( r ) {
				r.declarations.forEach( function ( d ) {
					if ( d.property !== lower ) return;
					if ( r === rule && d === lastDeclaration( r, lower ) && hasValue( value ) ) {
						var keepImportant = d.important && ! exact && ! /!\s*important\s*$/i.test( String( value ) );
						var raw = css.slice( d.start, d.end );
						var spacing = /^[-\w]+(\s*):(\s*)/.exec( raw ) || [ '', '', ' ' ];
						edits.push( { start: d.start, end: d.end, text: prop + spacing[ 1 ] + ':' + spacing[ 2 ] + value + ( keepImportant ? ' !important' : '' ) + ( /;$/.test( raw ) ? ';' : '' ) } );
						found = true;
						return;
					}
					var start = d.start;
					while ( start > r.bodyStart && /[ \t]/.test( css.charAt( start - 1 ) ) ) start--;
					var end = d.end;
					if ( css.charAt( end ) === '\n' && /\n[ \t]*$/.test( css.slice( r.bodyStart, start ) ) ) end++;
					edits.push( { start: start, end: end, text: '' } );
					var index = sheet.rules.indexOf( r );
					if ( emptied.indexOf( index ) === -1 ) emptied.push( index );
				} );
			} );
			if ( ! found && hasValue( value ) ) {
				additions.push( [ prop, String( value ) ] );
			}
		} );
		var out = applyEdits( css, edits );
		if ( additions.length ) {
			// Added after the rewrites, on fresh offsets, so an addition never
			// lands inside a removed range.
			var fresh = parseCss( out ).rules[ sheet.rules.indexOf( rule ) ];
			if ( fresh ) out = applyEdits( out, [ addToRule( out, fresh, additions, style ) ] );
		}
		return dropEmptied( out, emptied );
	}

	// The edit that adds declarations to an existing rule: after its last
	// declaration and before any nested rule.
	function addToRule( css, rule, pairs, style ) {
		var nested = rule.firstNestedStart !== undefined;
		var limit = nested ? rule.firstNestedStart : rule.bodyEnd;
		var body = css.slice( rule.bodyStart, rule.bodyEnd );
		var multiline = body.indexOf( '\n' ) !== -1;
		var last = css.slice( rule.bodyStart, limit ).replace( /\s+$/, '' );
		var at = rule.bodyStart + last.length;
		// A trailing comment is not a terminator: `red /* brand */` still
		// needs its ";".
		var prev = stripComments( last );
		var needsSemi = prev.trim() !== '' && ! /[;{}]\s*$/.test( prev );
		var decls = rule.declarations;
		var first = decls[ 0 ] && /^[-\w]+\s*:(\s*)/.exec( css.slice( decls[ 0 ].start, decls[ 0 ].end ) );
		var colon = first ? first[ 1 ] : style.colon;
		var pair = function ( p ) { return p[ 0 ] + ':' + colon + p[ 1 ]; };
		if ( multiline ) {
			var existing = /\n([ \t]*)\S/.exec( body );
			var innerIndent = existing ? existing[ 1 ] : ruleIndent( css, rule ) + style.unit;
			return { start: at, end: at, text: ( needsSemi ? ';' : '' ) + pairs.map( function ( p ) { return '\n' + innerIndent + pair( p ) + ';'; } ).join( '' ) };
		}
		if ( body.trim() === '' ) {
			var own = { unit: style.unit, multiline: style.multiline, selSpace: '', colon: colon, brace: style.brace, declSep: style.declSep, trailingSemi: style.trailingSemi };
			var text = formatRule( '', pairs, own, ruleIndent( css, rule ) );
			return { start: rule.bodyStart - 1, end: rule.end, text: text.slice( ruleIndent( css, rule ).length ) };
		}
		var sep = style.declSep;
		if ( decls.length > 1 ) sep = css.slice( decls[ 0 ].end, decls[ 1 ].start );
		var trailing = nested || ( decls.length ? /;$/.test( css.slice( decls[ decls.length - 1 ].start, decls[ decls.length - 1 ].end ) ) : style.trailingSemi );
		var lead = last.trim() === '' ? /^\s*/.exec( body )[ 0 ] : sep;
		var out = ( needsSemi ? ';' : '' ) + pairs.map( function ( p, k ) {
			return ( k === 0 ? lead : sep ) + pair( p ) + ( k < pairs.length - 1 || trailing ? ';' : '' );
		} ).join( '' );
		if ( last.trim() === '' ) {
			return { start: rule.bodyStart, end: rule.bodyStart + lead.length, text: out + ( nested ? sep : '' ) };
		}
		return { start: at, end: at, text: out };
	}

	function lastDeclaration( rule, property ) {
		var found = null;
		rule.declarations.forEach( function ( d ) { if ( d.property === property ) found = d; } );
		return found;
	}

	function ruleIndent( css, rule ) {
		var lineStart = css.lastIndexOf( '\n', rule.selectorStart - 1 ) + 1;
		var m = /^[ \t]*/.exec( css.slice( lineStart, rule.selectorStart ) );
		return m ? m[ 0 ] : '';
	}

	function appendBlock( css, text ) {
		var trimmed = css.replace( /\s+$/, '' );
		return trimmed === '' ? text + '\n' : trimmed + '\n' + text + '\n';
	}

	function applyEdits( text, edits ) {
		edits.sort( function ( a, b ) { return b.start - a.start || b.end - a.end; } );
		edits.forEach( function ( e ) {
			text = text.slice( 0, e.start ) + e.text + text.slice( e.end );
		} );
		return text;
	}

	/**
	 * Remove the rules this edit left with no content (by their index in
	 * parse order, which edits to declarations never change), and the
	 * at-rule blocks that removing them leaves empty. Rules the author left
	 * empty on purpose stay.
	 */
	function dropEmptied( css, indexes ) {
		if ( ! indexes.length ) return css;
		var sheet = parseCss( css );
		var ranges = [];
		indexes.forEach( function ( index ) {
			var r = sheet.rules[ index ];
			if ( r && css.slice( r.bodyStart, r.bodyEnd ).trim() === '' ) ranges.push( { start: r.selectorStart, end: r.end } );
		} );
		if ( ! ranges.length ) return css;
		sheet.blocks.slice().sort( function ( a, b ) { return ( a.end - a.start ) - ( b.end - b.start ); } ).forEach( function ( b ) {
			var inside = ranges.filter( function ( r ) { return r.start >= b.bodyStart && r.end <= b.bodyEnd; } );
			if ( ! inside.length ) return;
			var rest = '';
			var at = b.bodyStart;
			inside.slice().sort( function ( x, y ) { return x.start - y.start; } ).forEach( function ( r ) {
				rest += css.slice( at, r.start );
				at = r.end;
			} );
			rest += css.slice( at, b.bodyEnd );
			if ( rest.trim() !== '' ) return;
			ranges = ranges.filter( function ( r ) { return inside.indexOf( r ) === -1; } );
			ranges.push( { start: b.start, end: b.end } );
		} );
		return applyEdits( css, ranges.map( function ( r ) {
			var start = r.start;
			var end = r.end;
			var lineStart = css.lastIndexOf( '\n', start - 1 ) + 1;
			if ( /^[ \t]*$/.test( css.slice( lineStart, start ) ) ) start = lineStart;
			if ( css.charAt( end ) === '\n' ) end++;
			return { start: start, end: end, text: '' };
		} ) );
	}

	// ---- Structure ------------------------------------------------------

	/**
	 * Move a node before or after another node, or to the end of it
	 * ('inside'). Works across parents. Returns { html, path } with the
	 * moved node's new path.
	 */
	function relocate( tree, node, target, position ) {
		var range = node && ! node.php && outerRange( node );
		if ( ! range || ! target || target.php || target === node ) return null;
		for ( var p = target; p && p.type === 'element'; p = p.parent ) {
			if ( p === node ) return null;
		}
		var html = tree.html;
		var at;
		if ( position === 'inside' ) {
			if ( VOID.test( target.tag ) || target.closeStart === null || target.closeEnd <= target.closeStart || isRaw( target ) ) return null;
			at = target.closeStart;
		} else {
			var tr = outerRange( target );
			if ( ! tr ) return null;
			at = position === 'before' ? tr.start : tr.end;
		}
		// Moving across PHP would change what its control flow gates.
		if ( phpBetween( html, Math.min( at, range.start ), range.start ) || phpBetween( html, range.end, Math.max( at, range.end ) ) ) return null;
		var outer = html.slice( range.start, range.end );
		var line = lineBounds( html, range );
		var cutStart = range.start;
		var cutEnd = range.end;
		if ( line.ownLine ) {
			cutStart = line.lineStart;
			cutEnd = line.lineEnd < html.length ? line.lineEnd + 1 : line.lineEnd;
		}
		if ( at > cutStart && at < cutEnd ) return null;
		var without = html.slice( 0, cutStart ) + html.slice( cutEnd );
		if ( at >= cutEnd ) at -= cutEnd - cutStart;
		// Match the indentation of the destination line.
		var destLineStart = without.lastIndexOf( '\n', at - 1 ) + 1;
		var destIndent = /^[ \t]*/.exec( without.slice( destLineStart ) )[ 0 ];
		var multiline = without.indexOf( '\n' ) !== -1 && line.ownLine;
		var insert = outer;
		var insertAt = at;
		if ( multiline ) {
			var lineEndAt = without.indexOf( '\n', at );
			var restOfLine = without.slice( at, lineEndAt === -1 ? without.length : lineEndAt );
			if ( position === 'before' && /^[ \t]*$/.test( without.slice( destLineStart, at ) ) ) {
				insertAt = destLineStart;
				insert = destIndent + outer + '\n';
			} else if ( position === 'after' && /^[ \t\r]*$/.test( restOfLine ) ) {
				insert = '\n' + destIndent + outer;
			} else if ( position === 'inside' && /^[ \t]*$/.test( without.slice( destLineStart, at ) ) && destLineStart > 0 ) {
				// Closing tag on its own line: add a line above it, one level in.
				insertAt = destLineStart - 1;
				insert = '\n' + destIndent + indentUnit( html ) + outer;
			}
		}
		var next = without.slice( 0, insertAt ) + insert + without.slice( insertAt );
		var openAt = insertAt + insert.indexOf( outer );
		var moved = parse( next ).nodes.filter( function ( n ) { return n.openStart === openAt; } )[ 0 ];
		return { html: next, path: moved ? moved.path : null };
	}

	var READABLE = { h1: 'title', h2: 'title', h3: 'title', h4: 'title', h5: 'title', h6: 'title', p: 'text', a: 'link', img: 'image', ul: 'list', ol: 'list', li: 'item', button: 'button', section: 'section', figure: 'figure', figcaption: 'caption', span: 'label', svg: 'icon' };

	/**
	 * A readable, unused class for an element: block__part from the
	 * nearest ancestor class, else pb-tag. Unique within the HTML and CSS.
	 */
	function suggestClass( tree, node, css ) {
		var part = READABLE[ node.tag ] || node.tag;
		var base = 'pb-' + part;
		for ( var p = node.parent; p && p.type === 'element'; p = p.parent ) {
			var cls = ( getAttribute( p, 'class' ) || '' ).trim().split( /\s+/ )[ 0 ];
			if ( cls && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test( cls ) ) {
				base = cls.split( '__' )[ 0 ] + '__' + part;
				break;
			}
		}
		var taken = tree.html + '\n' + String( css || '' );
		var name = base;
		for ( var i = 2; new RegExp( '(^|[\\s."\'])' + name.replace( /[-_]/g, '\\$&' ) + '(?![\\w-])' ).test( taken ); i++ ) {
			name = base + '-' + i;
		}
		return name;
	}

	/** Elements in the section that carry a class. */
	function classCount( tree, className ) {
		return tree.nodes.filter( function ( n ) {
			return ( ' ' + ( getAttribute( n, 'class' ) || '' ).trim().replace( /\s+/g, ' ' ) + ' ' ).indexOf( ' ' + className + ' ' ) !== -1;
		} ).length;
	}

	/** The innermost element whose source range contains an offset. */
	function nodeAt( tree, offset ) {
		var found = null;
		tree.nodes.forEach( function ( n ) {
			var end = n.closeEnd !== null ? n.closeEnd : n.openEnd;
			if ( offset >= n.openStart && offset <= end && ( ! found || n.openStart >= found.openStart ) ) {
				found = n;
			}
		} );
		return found;
	}

	function label( node ) {
		if ( ! node || node.type !== 'element' ) return '';
		var id = getAttribute( node, 'id' );
		var cls = ( getAttribute( node, 'class' ) || '' ).trim().split( /\s+/ )[ 0 ];
		return node.tag + ( id ? '#' + id : ( cls ? '.' + cls : '' ) );
	}

	return {
		parse: parse,
		annotate: annotate,
		findByPath: findByPath,
		elementChildren: elementChildren,
		getAttribute: getAttribute,
		outerRange: outerRange,
		isClosed: isClosed,
		canEditText: canEditText,
		hasElementChildren: hasElementChildren,
		patch: patch,
		parseCss: parseCss,
		splitSelectors: splitSelectors,
		rulesForElement: rulesForElement,
		readDeclarations: readDeclarations,
		setDeclarations: setDeclarations,
		findRules: findRules,
		normalizeSelector: normalizeSelector,
		normalizeContext: normalizeContext,
		relocate: relocate,
		nodeAt: nodeAt,
		suggestClass: suggestClass,
		classCount: classCount,
		label: label,
		escapeAttr: escapeAttr,
		escapeText: escapeText,
		isVoid: function ( tag ) { return VOID.test( String( tag ).toLowerCase() ); }
	};
} );
