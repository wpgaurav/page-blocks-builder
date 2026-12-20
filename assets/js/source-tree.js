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
	var RAW = /^(script|style|textarea|title)$/;
	var INLINE = /^(a|abbr|b|bdi|bdo|br|cite|code|data|del|dfn|em|i|ins|kbd|mark|q|s|small|span|strong|sub|sup|time|u|var|wbr)$/;
	var TEXT_HOSTS = /^(h[1-6]|p|li|td|th|dt|dd|figcaption|blockquote|label|cite|summary|legend|caption|a|span|button|strong|em|b|i|small|mark|code|q|time|div|option)$/;
	// Opening one of these closes an open <p>, as the HTML parser does.
	var CLOSES_P = /^(address|article|aside|blockquote|details|dialog|div|dl|fieldset|figcaption|figure|footer|form|h[1-6]|header|hgroup|hr|main|menu|nav|ol|p|pre|section|table|ul)$/;
	var TOKEN = /<!--[\s\S]*?(?:-->|$)|<\?[\s\S]*?(?:\?>|$)|<![^>]*>|<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s+(?:"[^"]*"|'[^']*'|<\?[\s\S]*?\?>|[^'">])*)?\s*\/?>/g;
	var ATTR = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

	function implicitlyClosed( open, tag ) {
		if ( open === 'p' ) return CLOSES_P.test( tag );
		if ( open === 'li' ) return tag === 'li';
		if ( open === 'dt' || open === 'dd' ) return tag === 'dt' || tag === 'dd';
		if ( open === 'option' ) return tag === 'option' || tag === 'optgroup';
		if ( open === 'tr' ) return tag === 'tr';
		if ( open === 'td' || open === 'th' ) return tag === 'td' || tag === 'th' || tag === 'tr';
		return false;
	}

	function parseAttributes( openTag, offset, nameLength ) {
		var attrs = [];
		var body = openTag.slice( nameLength + 1 ).replace( /\/?>$/, '' );
		var base = offset + nameLength + 1;
		var m;
		ATTR.lastIndex = 0;
		while ( ( m = ATTR.exec( body ) ) ) {
			if ( ! m[ 0 ] ) {
				ATTR.lastIndex++;
				continue;
			}
			var value = m[ 2 ] !== undefined ? m[ 2 ] : ( m[ 3 ] !== undefined ? m[ 3 ] : ( m[ 4 ] !== undefined ? m[ 4 ] : null ) );
			attrs.push( {
				name: m[ 1 ].toLowerCase(),
				rawName: m[ 1 ],
				value: value === null ? '' : decodeEntities( value ),
				hasValue: value !== null,
				start: base + m.index,
				end: base + m.index + m[ 0 ].length
			} );
		}
		return attrs;
	}

	function decodeEntities( value ) {
		return value.replace( /&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, function ( all, code ) {
			var c = code.toLowerCase();
			if ( c === 'amp' ) return '&';
			if ( c === 'quot' ) return '"';
			if ( c === 'apos' ) return "'";
			if ( c === 'lt' ) return '<';
			if ( c === 'gt' ) return '>';
			if ( c === 'nbsp' ) return '\u00a0';
			var n = c.charAt( 1 ) === 'x' ? parseInt( c.slice( 2 ), 16 ) : parseInt( c.slice( 1 ), 10 );
			return isFinite( n ) ? String.fromCodePoint( n ) : all;
		} );
	}

	function escapeAttr( value ) {
		return String( value ).replace( /&/g, '&amp;' ).replace( /"/g, '&quot;' ).replace( /</g, '&lt;' ).replace( />/g, '&gt;' );
	}

	function escapeText( value ) {
		return String( value ).replace( /&/g, '&amp;' ).replace( /</g, '&lt;' ).replace( />/g, '&gt;' );
	}

	/**
	 * Parse HTML into a tree with offsets.
	 *
	 * Element: { id, type, tag, openStart, openEnd, closeStart, closeEnd,
	 * attrs, children, parent, path, php }. closeStart is null when the
	 * element is void or left open (a section may open a wrapper that a later
	 * section closes).
	 */
	function parse( html ) {
		html = String( html || '' );
		var rootNode = { type: 'root', tag: '#root', children: [], path: [], elementCount: 0, openEnd: 0, closeStart: html.length };
		var nodes = [];
		var stack = [ rootNode ];
		var cursor = 0;
		var token;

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

		TOKEN.lastIndex = 0;
		while ( ( token = TOKEN.exec( html ) ) ) {
			var raw = token[ 0 ];
			var start = token.index;
			var end = TOKEN.lastIndex;
			if ( raw.slice( 0, 4 ) === '<!--' ) {
				addText( cursor, start );
				top().children.push( { type: 'comment', start: start, end: end, parent: top() } );
				cursor = end;
				continue;
			}
			if ( raw.slice( 0, 2 ) === '<?' ) {
				addText( cursor, start );
				top().children.push( { type: 'php', start: start, end: end, parent: top() } );
				markPhp( stack );
				cursor = end;
				continue;
			}
			if ( raw.charAt( 1 ) === '!' ) {
				addText( cursor, start );
				cursor = end;
				continue;
			}
			var name = /^<(\/)?([a-zA-Z][a-zA-Z0-9:-]*)/.exec( raw );
			if ( ! name ) {
				continue;
			}
			addText( cursor, start );
			cursor = end;
			var tag = name[ 2 ].toLowerCase();

			if ( name[ 1 ] ) {
				for ( var i = stack.length - 1; i > 0; i-- ) {
					if ( stack[ i ].tag === tag ) {
						while ( stack.length - 1 > i ) {
							// Elements closed implicitly end where the parent closes.
							closeTop( start, start );
						}
						closeTop( start, end );
						break;
					}
				}
				continue;
			}

			while ( stack.length > 1 && implicitlyClosed( top().tag, tag ) ) {
				closeTop( start, start );
			}

			var parent = top();
			var element = {
				id: nodes.length,
				type: 'element',
				tag: tag,
				rawTag: name[ 2 ],
				openStart: start,
				openEnd: end,
				closeStart: null,
				closeEnd: null,
				selfClosing: /\/>$/.test( raw ),
				php: raw.indexOf( '<?' ) !== -1,
				attrs: [],
				children: [],
				parent: parent,
				path: parent.path.concat( parent.elementCount++ ),
				elementCount: 0
			};
			element.attrs = element.php ? [] : parseAttributes( raw, start, name[ 2 ].length );
			nodes.push( element );
			parent.children.push( element );
			if ( element.php ) {
				markPhp( stack );
			}

			if ( VOID.test( tag ) ) {
				continue;
			}
			if ( RAW.test( tag ) ) {
				var closing = new RegExp( '</' + tag + '\\s*>', 'ig' );
				closing.lastIndex = end;
				var close = closing.exec( html );
				if ( ! close ) {
					element.children.push( { type: 'text', start: end, end: html.length, parent: element } );
					cursor = html.length;
					TOKEN.lastIndex = html.length;
					break;
				}
				element.children.push( { type: 'text', start: end, end: close.index, parent: element } );
				element.closeStart = close.index;
				element.closeEnd = closing.lastIndex;
				cursor = closing.lastIndex;
				TOKEN.lastIndex = closing.lastIndex;
				continue;
			}
			if ( element.selfClosing && /:/.test( tag ) === false && isForeign( stack ) ) {
				element.closeStart = end;
				element.closeEnd = end;
				continue;
			}
			stack.push( element );
		}
		addText( cursor, html.length );

		return { html: html, root: rootNode, nodes: nodes };
	}

	// Self-closing syntax only closes elements inside SVG or MathML.
	function isForeign( stack ) {
		for ( var i = stack.length - 1; i > 0; i-- ) {
			if ( stack[ i ].tag === 'svg' || stack[ i ].tag === 'math' ) return true;
		}
		return false;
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

	/**
	 * A copy of the HTML with data-pbv="id" on every element, so canvas DOM
	 * nodes map straight back to source nodes. Inline event handlers and
	 * javascript: URLs are neutralised in the copy; the source is untouched.
	 */
	function annotate( tree ) {
		var html = tree.html;
		var inserts = [];
		var blocked = 0;
		tree.nodes.forEach( function ( node ) {
			if ( node.php || isInsideRaw( node ) ) return;
			var at = node.openEnd - ( node.selfClosing ? 2 : 1 );
			inserts.push( { at: at, text: ' data-pbv="' + node.id + '"' } );
			node.attrs.forEach( function ( attr ) {
				if ( /^on/.test( attr.name ) || ( /^(href|src|action|formaction|xlink:href)$/.test( attr.name ) && /^\s*javascript:/i.test( attr.value ) ) ) {
					inserts.push( { at: attr.start, end: attr.end, text: 'data-pbv-blocked-' + ( blocked++ ) } );
				}
			} );
		} );
		inserts.sort( function ( a, b ) { return b.at - a.at; } );
		inserts.forEach( function ( ins ) {
			html = html.slice( 0, ins.at ) + ins.text + html.slice( ins.end !== undefined ? ins.end : ins.at );
		} );
		// PHP never runs on the canvas; show it as an inert marker.
		return html.replace( /<\?[\s\S]*?(?:\?>|$)/g, '<span class="pbv-php" data-pbv-php>PHP</span>' );
	}

	function isInsideRaw( node ) {
		for ( var p = node.parent; p && p.type === 'element'; p = p.parent ) {
			if ( RAW.test( p.tag ) || p.tag === 'template' ) return true;
		}
		return false;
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
			if ( ! node || node.php || ! /^[a-z][a-z0-9-]*$/.test( tag ) || RAW.test( tag ) || RAW.test( node.tag ) ) return null;
			var wasVoid = VOID.test( node.tag );
			var nowVoid = VOID.test( tag );
			var html = tree.html;
			var open = html.slice( node.openStart, node.openEnd );
			var newOpen = '<' + tag + open.slice( 1 + node.rawTag.length );
			if ( wasVoid && ! nowVoid ) {
				newOpen = newOpen.replace( /\s*\/>$/, '>' );
				return result( html.slice( 0, node.openStart ) + newOpen + '</' + tag + '>' + html.slice( node.openEnd ), node.path );
			}
			if ( nowVoid && ! wasVoid ) {
				if ( node.closeStart === null || html.slice( node.openEnd, node.closeStart ).trim() !== '' ) return null;
				return result( html.slice( 0, node.openStart ) + newOpen + html.slice( node.closeEnd ), node.path );
			}
			if ( node.closeStart === null || node.closeEnd <= node.closeStart ) {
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
			if ( ! node || node.php || typeof markup !== 'string' || VOID.test( node.tag ) || RAW.test( node.tag ) || node.closeStart === null || node.closeEnd <= node.closeStart ) return null;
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

		// Append markup at the end of the section.
		append: function ( tree, markup ) {
			if ( typeof markup !== 'string' ) return null;
			var trimmed = tree.html.replace( /\s+$/, '' );
			var next = trimmed === '' ? markup : trimmed + '\n' + markup;
			return result( next + ( /\n$/.test( tree.html ) ? '\n' : '' ), [ elementChildren( tree.root ).length ] );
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

	/**
	 * Parse CSS into style rules with offsets and their at-rule context.
	 * Rule: { selector, selectorStart, selectorEnd, bodyStart, bodyEnd, end,
	 * context: [ '@media (max-width: 767px)', ... ], declarations }.
	 */
	function parseCss( css ) {
		css = String( css || '' );
		var rules = [];
		var i = 0;
		var n = css.length;

		function skipComment() {
			if ( css.charAt( i ) === '/' && css.charAt( i + 1 ) === '*' ) {
				var end = css.indexOf( '*/', i + 2 );
				i = end === -1 ? n : end + 2;
				return true;
			}
			return false;
		}

		function blockEnd( from ) {
			// From just after "{" to the index of its matching "}".
			var depth = 1;
			var j = from;
			var quote = null;
			for ( ; j < n; j++ ) {
				var c = css.charAt( j );
				if ( quote ) {
					if ( c === '\\' ) j++;
					else if ( c === quote ) quote = null;
					continue;
				}
				if ( c === '"' || c === "'" ) quote = c;
				else if ( c === '/' && css.charAt( j + 1 ) === '*' ) {
					var e = css.indexOf( '*/', j + 2 );
					j = e === -1 ? n : e + 1;
				} else if ( c === '{' ) depth++;
				else if ( c === '}' && --depth === 0 ) return j;
			}
			return n;
		}

		function walk( from, to, context ) {
			i = from;
			while ( i < to ) {
				if ( /\s/.test( css.charAt( i ) ) || skipComment() ) {
					if ( /\s/.test( css.charAt( i ) ) ) i++;
					continue;
				}
				var preludeStart = i;
				var quote = null;
				while ( i < to ) {
					var c = css.charAt( i );
					if ( quote ) {
						if ( c === '\\' ) i++;
						else if ( c === quote ) quote = null;
					} else if ( c === '"' || c === "'" ) quote = c;
					else if ( c === '{' || c === ';' || c === '}' ) break;
					i++;
				}
				var prelude = css.slice( preludeStart, i ).trim();
				if ( css.charAt( i ) !== '{' ) {
					i++;
					continue;
				}
				var bodyStart = i + 1;
				var close = blockEnd( bodyStart );
				var after = Math.min( close + 1, n );
				if ( prelude.charAt( 0 ) === '@' ) {
					blocks.push( { prelude: prelude.replace( /\s+/g, ' ' ), start: preludeStart, bodyStart: bodyStart, bodyEnd: close, end: after, context: context } );
					if ( /^@(media|supports|container|layer|document)\b/i.test( prelude ) ) {
						walk( bodyStart, close, context.concat( prelude.replace( /\s+/g, ' ' ) ) );
					}
				} else if ( prelude ) {
					var selectorEnd = preludeStart + css.slice( preludeStart, bodyStart - 1 ).replace( /\s+$/, '' ).length;
					rules.push( {
						selector: prelude.replace( /\s+/g, ' ' ),
						selectorStart: preludeStart,
						selectorEnd: selectorEnd,
						bodyStart: bodyStart,
						bodyEnd: close,
						end: after,
						context: context,
						declarations: parseDeclarations( css, bodyStart, close )
					} );
				}
				i = after;
			}
		}

		var blocks = [];
		walk( 0, n, [] );
		return { css: css, rules: rules, blocks: blocks };
	}

	function parseDeclarations( css, from, to ) {
		var out = [];
		var i = from;
		while ( i < to ) {
			var start = i;
			var quote = null;
			var depth = 0;
			while ( i < to ) {
				var c = css.charAt( i );
				if ( quote ) {
					if ( c === '\\' ) i++;
					else if ( c === quote ) quote = null;
				} else if ( c === '"' || c === "'" ) quote = c;
				else if ( c === '(' ) depth++;
				else if ( c === ')' ) depth--;
				else if ( c === ';' && depth <= 0 ) break;
				else if ( c === '/' && css.charAt( i + 1 ) === '*' ) {
					var e = css.indexOf( '*/', i + 2 );
					i = e === -1 ? to : e + 1;
				}
				i++;
			}
			var text = css.slice( start, i );
			var m = /^(\s*(?:\/\*[\s\S]*?\*\/\s*)*)([-a-zA-Z0-9_]+)\s*:([\s\S]*)$/.exec( text );
			if ( m ) {
				var value = m[ 3 ].trim();
				var important = /!\s*important\s*$/i.test( value );
				out.push( {
					property: m[ 2 ].toLowerCase(),
					value: value.replace( /\s*!\s*important\s*$/i, '' ),
					important: important,
					start: start + m[ 1 ].length,
					end: Math.min( i + 1, to )
				} );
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
	// reports as a rule for `.btn`.
	function matchableSelector( selector ) {
		return selector
			.replace( /::?(before|after|first-line|first-letter|marker|placeholder|selection|backdrop|file-selector-button)\b/gi, '' )
			.replace( /:(hover|focus|focus-visible|focus-within|active|visited|target|checked)\b/gi, '' )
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
	 * later declarations win, as in the cascade. Returns
	 * { property: { value, important } }.
	 */
	function readDeclarations( sheet, selector, context ) {
		var out = {};
		findRules( sheet, selector, context ).forEach( function ( rule ) {
			rule.declarations.forEach( function ( d ) {
				out[ d.property ] = { value: d.value, important: d.important };
			} );
		} );
		return out;
	}

	function validValue( value ) {
		return typeof value === 'string' && ! /[{};<>]|\/\*|\*\//.test( value ) && value.length <= 400;
	}

	/**
	 * Set or remove declarations for a selector in a context. values maps a
	 * property to a value, or to null / '' to remove it. Edits the last
	 * matching rule in place; creates the rule (and its @media block) when
	 * none exists. Returns the new CSS, or null when a value is unsafe.
	 */
	function setDeclarations( css, target, values, options ) {
		// exact: write values as given. Otherwise an existing !important is
		// kept when a control without an !important toggle changes the value.
		var exact = !! ( options && options.exact );
		css = String( css || '' );
		var props = Object.keys( values || {} ).filter( function ( p ) { return /^-{0,2}[a-zA-Z][a-zA-Z0-9-]*$/.test( p ); } );
		for ( var v = 0; v < props.length; v++ ) {
			var val = values[ props[ v ] ];
			if ( val !== null && val !== undefined && val !== '' && ! validValue( String( val ) ) ) return null;
		}
		var selector = String( target.selector || '' ).trim();
		if ( ! selector || /[{};<>]/.test( selector ) ) return null;
		var context = target.context ? ( Array.isArray( target.context ) ? target.context : [ target.context ] ) : [];
		var sheet = parseCss( css );
		var rules = findRules( sheet, selector, context );
		var unit = indentUnit( css );

		if ( rules.length ) {
			var rule = rules[ rules.length - 1 ];
			var edits = [];
			var additions = [];
			props.forEach( function ( prop ) {
				var value = values[ prop ];
				var lower = prop.toLowerCase();
				// Every matching declaration in every matching rule is
				// rewritten, so no earlier copy survives to compete.
				var found = false;
				rules.forEach( function ( r ) {
					r.declarations.forEach( function ( d ) {
						if ( d.property !== lower ) return;
						if ( r === rule && d === lastDeclaration( r, lower ) && value !== null && value !== undefined && value !== '' ) {
							var keepImportant = d.important && ! exact && ! /!\s*important\s*$/i.test( String( value ) );
							edits.push( { start: d.start, end: d.end, text: prop + ': ' + value + ( keepImportant ? ' !important' : '' ) + ';' } );
							found = true;
							return;
						}
						var start = d.start;
						while ( start > r.bodyStart && /[ \t]/.test( css.charAt( start - 1 ) ) ) start--;
						var end = d.end;
						if ( css.charAt( end ) === '\n' && /\n[ \t]*$/.test( css.slice( r.bodyStart, start ) ) ) end++;
						edits.push( { start: start, end: end, text: '' } );
					} );
				} );
				if ( ! found && value !== null && value !== undefined && value !== '' ) {
					additions.push( prop + ': ' + value + ';' );
				}
			} );
			if ( additions.length ) {
				var body = css.slice( rule.bodyStart, rule.bodyEnd );
				var multiline = body.indexOf( '\n' ) !== -1;
				var last = body.replace( /\s+$/, '' );
				var needsSemi = last.trim() !== '' && ! /;\s*$/.test( last ) && ! /\/\*[\s\S]*\*\/\s*$/.test( last );
				var at = rule.bodyStart + last.length;
				var innerIndent = ruleIndent( css, rule ) + unit;
				var existing = /\n([ \t]*)\S/.exec( body );
				if ( existing ) innerIndent = existing[ 1 ];
				var text = ( needsSemi ? ';' : '' ) + additions.map( function ( a ) {
					return multiline || last.trim() === '' ? '\n' + innerIndent + a : ' ' + a;
				} ).join( '' );
				if ( ! multiline && last.trim() === '' ) {
					text += '\n' + ruleIndent( css, rule );
					at = rule.bodyStart;
					edits.push( { start: rule.bodyStart, end: rule.bodyEnd, text: text } );
				} else {
					edits.push( { start: at, end: at, text: text } );
				}
			}
			var out = applyEdits( css, edits );
			return dropEmptyRules( out );
		}

		var additionsNew = props.filter( function ( p ) {
			var value = values[ p ];
			return value !== null && value !== undefined && value !== '';
		} ).map( function ( p ) { return p + ': ' + values[ p ] + ';'; } );
		if ( ! additionsNew.length ) return css;

		var topBlocks = sheet.blocks.filter( function ( b ) { return ! b.context.length; } );
		if ( ! context.length ) {
			var ruleText = selector + ' {\n' + additionsNew.map( function ( a ) { return unit + a; } ).join( '\n' ) + '\n}';
			// Base rules go before the first @media block so responsive rules
			// keep overriding them.
			var firstMedia = topBlocks.filter( function ( b ) { return /^@media\b/i.test( b.prelude ); } )[ 0 ];
			if ( firstMedia ) {
				return css.slice( 0, firstMedia.start ) + ruleText + '\n' + css.slice( firstMedia.start );
			}
			return appendBlock( css, ruleText );
		}

		var prelude = context[ context.length - 1 ];
		var block = topBlocks.filter( function ( b ) { return normalizeContext( [ b.prelude ] ) === normalizeContext( [ prelude ] ) && context.length === 1; } ).pop();
		if ( block ) {
			var inner = css.slice( block.bodyStart, block.bodyEnd );
			var lastInner = inner.replace( /\s+$/, '' );
			var at2 = block.bodyStart + lastInner.length;
			var nested = '\n' + unit + selector + ' {\n' + additionsNew.map( function ( a ) { return unit + unit + a; } ).join( '\n' ) + '\n' + unit + '}';
			return css.slice( 0, at2 ) + nested + ( lastInner.trim() === '' ? '\n' : '' ) + css.slice( at2 );
		}
		var mediaText = prelude + ' {\n' + unit + selector + ' {\n' + additionsNew.map( function ( a ) { return unit + unit + a; } ).join( '\n' ) + '\n' + unit + '}\n}';
		// Wider breakpoints first: insert before the first narrower block.
		var width = maxWidth( prelude );
		if ( width !== null ) {
			var narrower = topBlocks.filter( function ( b ) {
				var w = maxWidth( b.prelude );
				return /^@media\b/i.test( b.prelude ) && w !== null && w < width;
			} )[ 0 ];
			if ( narrower ) {
				return css.slice( 0, narrower.start ) + mediaText + '\n' + css.slice( narrower.start );
			}
		}
		return appendBlock( css, mediaText );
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

	// Remove rules left with no declarations, and @media blocks left empty.
	function dropEmptyRules( css ) {
		for ( var pass = 0; pass < 3; pass++ ) {
			var sheet = parseCss( css );
			var empty = sheet.rules.filter( function ( r ) { return css.slice( r.bodyStart, r.bodyEnd ).trim() === ''; } );
			var emptyBlocks = sheet.blocks.filter( function ( b ) { return /^@media\b/i.test( b.prelude ) && css.slice( b.bodyStart, b.bodyEnd ).trim() === ''; } );
			var ranges = empty.map( function ( r ) { return { start: r.selectorStart, end: r.end }; } )
				.concat( emptyBlocks.map( function ( b ) { return { start: b.start, end: b.end }; } ) );
			if ( ! ranges.length ) return css;
			css = applyEdits( css, ranges.map( function ( r ) {
				var start = r.start;
				var end = r.end;
				var lineStart = css.lastIndexOf( '\n', start - 1 ) + 1;
				if ( /^[ \t]*$/.test( css.slice( lineStart, start ) ) ) start = lineStart;
				if ( css.charAt( end ) === '\n' ) end++;
				return { start: start, end: end, text: '' };
			} ) );
		}
		return css;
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
			if ( VOID.test( target.tag ) || target.closeStart === null || target.closeEnd <= target.closeStart || RAW.test( target.tag ) ) return null;
			at = target.closeStart;
		} else {
			var tr = outerRange( target );
			if ( ! tr ) return null;
			at = position === 'before' ? tr.start : tr.end;
		}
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
