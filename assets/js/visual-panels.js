/**
 * Visual mode inspector panels: Layers, Element and Styles.
 *
 * Every change goes through the element context (ctx) built by
 * visual-canvas.js, which patches the section's HTML or CSS source.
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
	var useState = wp.element.useState;
	var useEffect = wp.element.useEffect;
	var useMemo = wp.element.useMemo;
	var useRef = wp.element.useRef;
	var __ = wp.i18n.__;
	var sprintf = wp.i18n.sprintf;
	var _n = wp.i18n._n;
	var PanelBody = wp.components.PanelBody;
	var TextControl = wp.components.TextControl;
	var SelectControl = wp.components.SelectControl;
	var Button = wp.components.Button;
	var useSelect = wp.data.useSelect;

	var TD = 'page-blocks-builder';
	var CLASS_RE = /^-?[_a-zA-Z][_a-zA-Z0-9-]*$/;
	var ATTR_RE = /^[a-zA-Z_:@][a-zA-Z0-9_:.@-]*$/;
	var TAGS = [ 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'a', 'button', 'ul', 'ol', 'li', 'figure', 'figcaption', 'blockquote', 'strong', 'em', 'small', 'label', 'img' ];
	var clipboard = null;

	function icon( name ) {
		return el( 'span', { className: 'gt-pb-ui-icon pbv-icon', 'data-icon': name, 'aria-hidden': true } );
	}

	var TAG_ICONS = {
		section: 'section', header: 'layout-navbar', footer: 'layout-bottombar', main: 'box', article: 'article', aside: 'box', nav: 'layout-navbar',
		div: 'square', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading',
		p: 'pilcrow', span: 'letter-t', strong: 'letter-t', em: 'letter-t', small: 'letter-t', a: 'link', button: 'click',
		img: 'photo', picture: 'photo', figure: 'photo', svg: 'vector', video: 'video', iframe: 'video',
		ul: 'list', ol: 'list-numbers', li: 'point', table: 'table', form: 'forms', input: 'forms', label: 'forms', select: 'forms', textarea: 'forms',
		script: 'braces', style: 'braces'
	};

	function tagIcon( tag ) {
		return icon( TAG_ICONS[ tag ] || 'code' );
	}

	function stop( event ) {
		event.stopPropagation();
	}

	// A text field that keeps its own value while typing and commits on
	// blur or Enter, so the source is patched once per edit.
	function CommitField( props ) {
		var state = useState( props.value || '' );
		var value = state[ 0 ];
		var setValue = state[ 1 ];
		useEffect( function () { setValue( props.value || '' ); }, [ props.value ] );
		// A typed value is kept when the field unmounts before blur (another
		// element was selected on the canvas).
		var pending = useRef( { value: value, props: props } );
		pending.current = { value: value, props: props };
		useEffect( function () {
			return function () {
				var p = pending.current;
				if ( ! p.props.live && p.value !== ( p.props.value || '' ) ) {
					p.props.onCommit( p.value );
				}
			};
		}, [] );
		function commit() {
			if ( value !== ( props.value || '' ) ) {
				props.onCommit( value );
			}
		}
		return el( TextControl, {
			label: props.label,
			hideLabelFromVision: props.hideLabel,
			value: value,
			placeholder: props.placeholder,
			help: props.help,
			list: props.list,
			__nextHasNoMarginBottom: true,
			__next40pxDefaultSize: true,
			onChange: function ( next ) {
				setValue( next );
				if ( props.live ) {
					props.onCommit( next );
				}
			},
			onBlur: props.live ? undefined : commit,
			onKeyDown: function ( event ) {
				event.stopPropagation();
				if ( event.key === 'Enter' && ! props.live ) {
					event.preventDefault();
					commit();
				}
			}
		} );
	}

	// ---- Layers ----------------------------------------------------------

	function Layers( props ) {
		var tree = props.tree;
		var selected = props.node;
		var collapsedState = useState( {} );
		var collapsed = collapsedState[ 0 ];
		var setCollapsed = collapsedState[ 1 ];
		var queryState = useState( '' );
		var query = queryState[ 0 ];
		var setQuery = queryState[ 1 ];
		var dragState = useState( null );
		var drag = dragState[ 0 ];
		var setDrag = dragState[ 1 ];
		var dropState = useState( null );
		var drop = dropState[ 0 ];
		var setDrop = dropState[ 1 ];
		var listRef = useRef( null );
		// The dragged node's id, read synchronously so one drag drops once.
		var dragRef = useRef( null );

		var open = {};
		for ( var a = selected && selected.parent; a && a.type === 'element'; a = a.parent ) {
			open[ a.id ] = true;
		}

		function isCollapsed( n ) {
			if ( open[ n.id ] ) return false;
			if ( n.id in collapsed ) return collapsed[ n.id ];
			return n.path.length > 2;
		}

		var rows = [];
		var needle = query.trim().toLowerCase();
		( function walk( nodes, depth ) {
			nodes.forEach( function ( n ) {
				if ( n.type !== 'element' ) return;
				var label = props.labelFor( n );
				var kids = T.elementChildren( n );
				if ( ! needle || label.toLowerCase().indexOf( needle ) !== -1 ) {
					rows.push( { node: n, depth: needle ? 0 : depth, label: label, hasKids: kids.length > 0 } );
				}
				if ( kids.length && ( needle || ! isCollapsed( n ) ) ) {
					walk( n.children, depth + 1 );
				}
			} );
		} )( tree.root.children, 0 );

		useEffect( function () {
			var list = listRef.current;
			var row = list && list.querySelector( '.is-selected' );
			if ( row && row.scrollIntoView ) {
				row.scrollIntoView( { block: 'nearest' } );
			}
		}, [ selected && selected.id ] );

		function toggle( n ) {
			var next = Object.assign( {}, collapsed );
			next[ n.id ] = ! isCollapsed( n );
			setCollapsed( next );
		}

		function onKeyDown( event ) {
			event.stopPropagation();
			var index = rows.findIndex( function ( r ) { return r.node === selected; } );
			if ( ( event.key === 'ArrowDown' || event.key === 'ArrowUp' ) && event.altKey && selected && props.onMove ) {
				event.preventDefault();
				props.onMove( selected, event.key === 'ArrowUp' ? -1 : 1 );
				return;
			}
			if ( event.key === 'ArrowDown' || event.key === 'ArrowUp' ) {
				event.preventDefault();
				var nextRow = rows[ Math.max( 0, Math.min( rows.length - 1, index + ( event.key === 'ArrowDown' ? 1 : -1 ) ) ) ];
				if ( nextRow ) props.onSelect( nextRow.node );
			} else if ( ( event.key === 'ArrowLeft' || event.key === 'ArrowRight' ) && selected ) {
				event.preventDefault();
				var kids = T.elementChildren( selected ).length > 0;
				if ( event.key === 'ArrowLeft' && kids && ! isCollapsed( selected ) ) toggle( selected );
				else if ( event.key === 'ArrowLeft' && selected.parent.type === 'element' ) props.onSelect( selected.parent );
				else if ( event.key === 'ArrowRight' && kids && isCollapsed( selected ) ) toggle( selected );
			}
		}

		function dropPosition( event, row ) {
			var box = event.currentTarget.getBoundingClientRect();
			var y = ( event.clientY - box.top ) / Math.max( 1, box.height );
			var container = ! T.isVoid( row.node.tag ) && row.node.closeStart !== null && ! /^(script|style|textarea|title|noscript|iframe|xmp|noembed|noframes|plaintext|template)$/.test( row.node.tag );
			if ( container && y > 0.3 && y < 0.7 ) return 'inside';
			return y < 0.5 ? 'before' : 'after';
		}

		return el( 'div', { className: 'pbv-layers' },
			el( TextControl, {
				label: __( 'Find an element', TD ),
				hideLabelFromVision: true,
				placeholder: __( 'Find an element…', TD ),
				value: query,
				__nextHasNoMarginBottom: true,
				__next40pxDefaultSize: true,
				onChange: setQuery,
				onKeyDown: stop
			} ),
			el( 'div', { className: 'pbv-tree', role: 'tree', 'aria-label': __( 'Section layers. Arrow keys select, Alt+Up and Alt+Down move the element.', TD ), ref: listRef, onKeyDown: onKeyDown },
				rows.length === 0 && el( 'p', { className: 'pbv-empty' }, __( 'No elements match.', TD ) ),
				rows.map( function ( row ) {
					var n = row.node;
					var isSelected = n === selected;
					var draggable = !! T.outerRange( n ) && ! needle;
					var dropHere = drop && drop.id === n.id ? ' is-drop-' + drop.position : '';
					return el( 'div', {
						key: n.id,
						role: 'treeitem',
						'aria-level': row.depth + 1,
						'aria-selected': isSelected,
						'aria-expanded': row.hasKids ? ! isCollapsed( n ) : undefined,
						tabIndex: isSelected || ( ! selected && row === rows[ 0 ] ) ? 0 : -1,
						className: 'pbv-row' + ( isSelected ? ' is-selected' : '' ) + dropHere + ( drag === n.id ? ' is-dragging' : '' ),
						style: { paddingLeft: ( 4 + row.depth * 14 ) + 'px' },
						draggable: draggable,
						onClick: function () { props.onSelect( n ); },
						onFocus: function ( event ) { if ( event.target === event.currentTarget && ! isSelected ) props.onSelect( n ); },
						onDragStart: function ( event ) {
							dragRef.current = n.id;
							setDrag( n.id );
							event.dataTransfer.effectAllowed = 'move';
							event.dataTransfer.setData( 'text/plain', String( n.id ) );
						},
						onDragEnd: function () { dragRef.current = null; setDrag( null ); setDrop( null ); },
						onDragOver: function ( event ) {
							if ( dragRef.current === null || dragRef.current === n.id ) return;
							event.preventDefault();
							var position = dropPosition( event, row );
							if ( ! drop || drop.id !== n.id || drop.position !== position ) setDrop( { id: n.id, position: position } );
						},
						onDragLeave: function () { if ( drop && drop.id === n.id ) setDrop( null ); },
						onDrop: function ( event ) {
							event.preventDefault();
							var id = dragRef.current;
							dragRef.current = null;
							if ( id === null || id === n.id ) return;
							var moving = tree.nodes[ id ];
							var position = dropPosition( event, row );
							setDrag( null );
							setDrop( null );
							if ( moving ) props.onRelocate( moving, n, position );
						}
					},
						row.hasKids && ! needle
							? el( 'button', {
								type: 'button',
								className: 'pbv-caret' + ( isCollapsed( n ) ? '' : ' is-open' ),
								tabIndex: -1,
								'aria-label': isCollapsed( n ) ? __( 'Expand', TD ) : __( 'Collapse', TD ),
								onClick: function ( event ) { event.stopPropagation(); toggle( n ); }
							}, icon( 'chevron-right' ) )
							: el( 'span', { className: 'pbv-caret-space', 'aria-hidden': true } ),
						tagIcon( n.tag ),
						el( 'span', { className: 'pbv-row-tag' }, n.tag ),
						el( 'span', { className: 'pbv-row-label' }, row.label.slice( n.tag.length ) )
					);
				} )
			)
		);
	}

	// ---- Element ---------------------------------------------------------

	function ElementPanel( props ) {
		var ctx = props.ctx;
		var node = props.node;
		var info = ctx.element;
		var classes = ( info.attributes[ 'class' ] || '' ).trim().split( /\s+/ ).filter( Boolean );
		var addClassState = useState( '' );
		var newAttrState = useState( { name: '', value: '' } );
		var errorState = useState( '' );
		var raw = /^(script|style|textarea|title|noscript|iframe|xmp|noembed|noframes|plaintext|template)$/.test( info.tag );
		var tagOptions = api.applyFilters( 'pbb.inspector.tagOptions', TAGS.slice(), info );
		if ( tagOptions.indexOf( info.tag ) === -1 ) tagOptions = [ info.tag ].concat( tagOptions );
		var others = Object.keys( info.attributes ).filter( function ( name ) { return name !== 'class' && name !== 'id'; } );
		var textOnly = info.canEditText && ! T.hasElementChildren( node );
		var S = window.gtPbShared;
		var shared = S ? S.useShared() : null;

		function setClasses( list ) {
			ctx.setAttribute( 'class', list.length ? list.join( ' ' ) : null );
		}

		function addClass() {
			var names = addClassState[ 0 ].trim().replace( /^\./, '' ).split( /\s+/ ).filter( Boolean );
			if ( ! names.length ) return;
			var bad = names.filter( function ( c ) { return ! CLASS_RE.test( c ); } );
			if ( bad.length ) {
				errorState[ 1 ]( sprintf( __( '"%s" is not a valid class name.', TD ), bad[ 0 ] ) );
				return;
			}
			errorState[ 1 ]( '' );
			setClasses( classes.concat( names.filter( function ( c ) { return classes.indexOf( c ) === -1; } ) ) );
			addClassState[ 1 ]( '' );
		}

		function addAttribute() {
			var draft = newAttrState[ 0 ];
			var name = draft.name.trim();
			if ( ! ATTR_RE.test( name ) || /^on/i.test( name ) || name === 'class' || name === 'id' ) {
				errorState[ 1 ]( /^on/i.test( name ) ? __( 'Event handler attributes belong in the section JavaScript.', TD ) : __( 'Use a valid attribute name.', TD ) );
				return;
			}
			errorState[ 1 ]( '' );
			ctx.setAttribute( name, draft.value );
			newAttrState[ 1 ]( { name: '', value: '' } );
		}

		return el( Fragment, null,
			el( 'div', { className: 'pbv-field-grid' },
				el( SelectControl, {
					label: __( 'HTML tag', TD ),
					value: info.tag,
					disabled: raw,
					options: tagOptions.map( function ( t ) { return { label: t, value: t }; } ),
					__nextHasNoMarginBottom: true,
					__next40pxDefaultSize: true,
					onChange: function ( tag ) { ctx.renameTag( tag ); }
				} ),
				el( CommitField, {
					label: 'ID',
					value: info.attributes.id || '',
					onCommit: function ( value ) { ctx.setAttribute( 'id', value.trim() ? value.trim() : null ); }
				} )
			),
			el( 'div', { className: 'pbv-field' },
				el( 'span', { className: 'pbv-field-label' }, __( 'Classes', TD ) ),
				el( 'div', { className: 'pbv-chips' },
					classes.map( function ( c ) {
						var count = T.classCount( props.tree, c );
						return el( 'span', { key: c, className: 'pbv-chip' + ( count > 1 ? ' is-shared' : '' ), title: count > 1 ? sprintf( _n( 'Used by %d element in this section', 'Used by %d elements in this section', count, TD ), count ) : undefined },
							S && S.slugOf( c ) && S.get( S.slugOf( c ) )
								? el( 'span', { className: 'pbv-chip-shared', title: '.' + c }, icon( 'world' ), S.get( S.slugOf( c ) ).title )
								: el( 'code', null, '.' + c ),
							count > 1 && el( 'span', { className: 'pbv-chip-count' }, '×' + count ),
							el( 'button', {
								type: 'button',
								className: 'pbv-chip-remove',
								'aria-label': sprintf( __( 'Remove class %s', TD ), c ),
								onClick: function () { setClasses( classes.filter( function ( x ) { return x !== c; } ) ); }
							}, icon( 'x' ) )
						);
					} )
				),
				el( 'div', { className: 'pbv-inline-add' },
					el( TextControl, {
						label: __( 'Add a class', TD ),
						hideLabelFromVision: true,
						placeholder: __( 'Add a class', TD ),
						value: addClassState[ 0 ],
						list: 'pbv-shared-classes',
						__nextHasNoMarginBottom: true,
						__next40pxDefaultSize: true,
						onChange: addClassState[ 1 ],
						onKeyDown: function ( event ) {
							event.stopPropagation();
							if ( event.key === 'Enter' ) { event.preventDefault(); addClass(); }
						}
					} ),
					el( Button, { variant: 'secondary', onClick: addClass, __next40pxDefaultSize: true }, __( 'Add', TD ) )
				)
			),
			info.tag === 'img' && el( 'div', { className: 'pbv-field pbv-image' },
				el( 'span', { className: 'pbv-field-label' }, __( 'Image', TD ) ),
				info.attributes.src && el( 'img', { className: 'pbv-image-preview', src: info.attributes.src, alt: '' } ),
				el( 'div', { className: 'pbv-inline-add' },
					el( Button, { variant: 'secondary', icon: icon( 'photo' ), __next40pxDefaultSize: true, onClick: function () { ctx.replaceImage(); } }, info.attributes.src ? __( 'Replace from media library', TD ) : __( 'Choose from media library', TD ) )
				),
				el( CommitField, {
					label: __( 'Alternative text', TD ),
					value: info.attributes.alt || '',
					help: __( 'Describe the image for people who can\'t see it. Leave empty only for decorative images.', TD ),
					onCommit: function ( value ) { ctx.setAttribute( 'alt', value ); }
				} )
			),
			shared && el( 'datalist', { id: 'pbv-shared-classes' },
				Object.keys( shared.records ).map( function ( slug ) {
					return el( 'option', { key: slug, value: S.className( slug ), label: sprintf( __( 'Shared: %s', TD ), shared.records[ slug ].title ) } );
				} )
			),
			textOnly && el( CommitField, {
				label: __( 'Text', TD ),
				value: node.children.length ? decode( props.tree.html.slice( node.openEnd, node.closeStart ).trim() ) : '',
				onCommit: function ( value ) { ctx.setText( value ); }
			} ),
			others.length > 0 && el( 'div', { className: 'pbv-field' },
				el( 'span', { className: 'pbv-field-label' }, __( 'Attributes', TD ) ),
				others.map( function ( name ) {
					return el( 'div', { key: name, className: 'pbv-attr-row' },
						el( 'code', { className: 'pbv-attr-name' }, name ),
						el( CommitField, {
							label: name,
							hideLabel: true,
							value: info.attributes[ name ],
							onCommit: function ( value ) { ctx.setAttribute( name, value ); }
						} ),
						el( Button, {
							icon: icon( 'x' ),
							label: sprintf( __( 'Remove %s', TD ), name ),
							size: 'small',
							onClick: function () { ctx.setAttribute( name, null ); }
						} )
					);
				} )
			),
			el( 'div', { className: 'pbv-field' },
				el( 'span', { className: 'pbv-field-label' }, __( 'Add an attribute', TD ) ),
				el( 'div', { className: 'pbv-attr-row' },
					el( TextControl, {
						label: __( 'Name', TD ),
						hideLabelFromVision: true,
						placeholder: info.tag === 'a' ? 'target' : 'data-name',
						value: newAttrState[ 0 ].name,
						list: 'pbv-attr-suggestions',
						__nextHasNoMarginBottom: true,
						__next40pxDefaultSize: true,
						onChange: function ( v ) { newAttrState[ 1 ]( { name: v, value: newAttrState[ 0 ].value } ); },
						onKeyDown: stop
					} ),
					el( TextControl, {
						label: __( 'Value', TD ),
						hideLabelFromVision: true,
						placeholder: __( 'Value', TD ),
						value: newAttrState[ 0 ].value,
						__nextHasNoMarginBottom: true,
						__next40pxDefaultSize: true,
						onChange: function ( v ) { newAttrState[ 1 ]( { name: newAttrState[ 0 ].name, value: v } ); },
						onKeyDown: function ( event ) {
							event.stopPropagation();
							if ( event.key === 'Enter' ) { event.preventDefault(); addAttribute(); }
						}
					} ),
					el( Button, { variant: 'secondary', onClick: addAttribute, __next40pxDefaultSize: true }, __( 'Add', TD ) )
				),
				el( 'datalist', { id: 'pbv-attr-suggestions' },
					attributeSuggestions( info ).map( function ( name ) { return el( 'option', { key: name, value: name } ); } )
				)
			),
			errorState[ 0 ] && el( 'p', { className: 'pbv-error', role: 'alert' }, errorState[ 0 ] )
		);
	}

	function decode( html ) {
		var probe = document.createElement( 'textarea' );
		probe.innerHTML = html;
		return probe.value;
	}

	function attributeSuggestions( info ) {
		var byTag = {
			a: [ 'href', 'target', 'rel', 'title', 'download' ],
			img: [ 'src', 'alt', 'width', 'height', 'loading', 'decoding', 'srcset', 'sizes' ],
			button: [ 'type', 'aria-expanded', 'aria-controls' ],
			input: [ 'type', 'name', 'placeholder', 'required', 'value' ],
			iframe: [ 'src', 'title', 'loading', 'allow' ]
		};
		var list = ( byTag[ info.tag ] || [] ).concat( [ 'title', 'role', 'aria-label', 'aria-hidden', 'tabindex', 'hidden', 'lang', 'data-' ] );
		return api.applyFilters( 'pbb.inspector.attributeSuggestions', list.filter( function ( n, i ) {
			return list.indexOf( n ) === i && ! ( n in info.attributes );
		} ), info );
	}

	// ---- Styles ----------------------------------------------------------

	function opts( list ) {
		return list.map( function ( v ) { return { label: v, value: v }; } );
	}

	var GROUPS = [
		{ name: 'layout', icon: 'layout-grid', label: __( 'Layout', TD ), controls: [
			{ property: 'display', type: 'select', options: [ 'block', 'flex', 'grid', 'inline', 'inline-block', 'inline-flex', 'contents', 'none' ] },
			{ property: 'flex-direction', type: 'select', options: [ 'row', 'row-reverse', 'column', 'column-reverse' ] },
			{ property: 'flex-wrap', type: 'select', options: [ 'nowrap', 'wrap', 'wrap-reverse' ] },
			{ property: 'justify-content', type: 'select', options: [ 'flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly', 'stretch' ] },
			{ property: 'align-items', type: 'select', options: [ 'stretch', 'flex-start', 'center', 'flex-end', 'baseline' ] },
			{ property: 'gap' },
			{ property: 'grid-template-columns', placeholder: 'repeat(3, 1fr)' },
			{ property: 'grid-column' },
			{ property: 'flex' },
			{ property: 'order' }
		] },
		{ name: 'sizing', icon: 'dimensions', label: __( 'Sizing', TD ), controls: [
			{ property: 'width' }, { property: 'max-width' }, { property: 'min-width' },
			{ property: 'height' }, { property: 'min-height' }, { property: 'max-height' },
			{ property: 'aspect-ratio', placeholder: '16 / 9' },
			{ property: 'object-fit', type: 'select', options: [ 'fill', 'contain', 'cover', 'none', 'scale-down' ] },
			{ property: 'overflow', type: 'select', options: [ 'visible', 'hidden', 'clip', 'auto', 'scroll' ] }
		] },
		{ name: 'spacing', icon: 'box-padding', label: __( 'Spacing', TD ), controls: [
			{ property: 'padding', placeholder: '24px 16px' }, { property: 'margin', placeholder: '0 auto' },
			{ property: 'padding-block' }, { property: 'padding-inline' },
			{ property: 'margin-block' }, { property: 'margin-inline' }
		] },
		{ name: 'typography', icon: 'typography', label: __( 'Typography', TD ), controls: [
			{ property: 'font-size', presets: 'fontSizes' },
			{ property: 'font-weight', type: 'select', options: [ '400', '500', '600', '700', '800', '900' ] },
			{ property: 'line-height' }, { property: 'letter-spacing' },
			{ property: 'font-family' },
			{ property: 'text-align', type: 'select', options: [ 'left', 'center', 'right', 'justify', 'start', 'end' ] },
			{ property: 'text-transform', type: 'select', options: [ 'none', 'uppercase', 'lowercase', 'capitalize' ] },
			{ property: 'text-decoration' },
			{ property: 'color', presets: 'colors' }
		] },
		{ name: 'background', icon: 'paint', label: __( 'Background', TD ), controls: [
			{ property: 'background-color', presets: 'colors' },
			{ property: 'background', placeholder: 'linear-gradient(…)' },
			{ property: 'background-image', media: true }, { property: 'background-size', type: 'select', options: [ 'auto', 'cover', 'contain' ] }, { property: 'background-position' }, { property: 'background-repeat', type: 'select', options: [ 'no-repeat', 'repeat', 'repeat-x', 'repeat-y' ] }
		] },
		{ name: 'borders', icon: 'border-radius', label: __( 'Borders', TD ), controls: [
			{ property: 'border', placeholder: '1px solid #ddd' }, { property: 'border-width' },
			{ property: 'border-color', presets: 'colors' }, { property: 'border-radius' },
			{ property: 'outline' }
		] },
		{ name: 'effects', icon: 'sparkles', label: __( 'Effects', TD ), controls: [
			{ property: 'box-shadow' }, { property: 'opacity' }, { property: 'transform' },
			{ property: 'transition' }, { property: 'filter' }, { property: 'cursor', type: 'select', options: [ 'auto', 'pointer', 'default', 'text', 'not-allowed' ] }
		] },
		{ name: 'position', icon: 'arrows-move', label: __( 'Position', TD ), controls: [
			{ property: 'position', type: 'select', options: [ 'static', 'relative', 'absolute', 'fixed', 'sticky' ] },
			{ property: 'top' }, { property: 'right' }, { property: 'bottom' }, { property: 'left' },
			{ property: 'inset' }, { property: 'z-index' }
		] },
		{ name: 'visibility', icon: 'eye', label: __( 'Visibility', TD ), controls: [
			{ property: 'visibility', type: 'select', options: [ 'visible', 'hidden' ] },
			{ property: 'pointer-events', type: 'select', options: [ 'auto', 'none' ] }
		] }
	];

	function breakpointList() {
		var raw = api.breakpoints || { desktop: 0 };
		var labels = { desktop: __( 'Desktop', TD ), tablet: __( 'Tablet', TD ), mobile: __( 'Mobile', TD ) };
		return Object.keys( raw ).map( function ( name ) {
			return { name: name, width: raw[ name ], label: labels[ name ] || name.charAt( 0 ).toUpperCase() + name.slice( 1 ) };
		} );
	}

	function contextFor( width ) {
		return width ? '@media (max-width: ' + width + 'px)' : '';
	}

	// A selector suffix made only of pseudo-classes and pseudo-elements,
	// such as :hover, ::before or :nth-child(2n+1):not(.is-open).
	var PSEUDO_RE = /^(?::{1,2}[a-zA-Z][a-zA-Z-]*(?:\([^(){};<>]*\))?)+$/;

	var EXTRA_STATES = [
		{ name: 'active', suffix: ':active', label: ':active' },
		{ name: 'focus-within', suffix: ':focus-within', label: ':focus-within' },
		{ name: 'visited', suffix: ':visited', label: ':visited' },
		{ name: 'first-child', suffix: ':first-child', label: ':first-child' },
		{ name: 'last-child', suffix: ':last-child', label: ':last-child' },
		{ name: 'disabled', suffix: ':disabled', label: ':disabled' },
		{ name: 'before', suffix: '::before', label: '::before' },
		{ name: 'after', suffix: '::after', label: '::after' },
		{ name: 'placeholder', suffix: '::placeholder', label: '::placeholder' },
		{ name: 'marker', suffix: '::marker', label: '::marker' },
		{ name: 'selection', suffix: '::selection', label: '::selection' }
	];

	function stateList() {
		var raw = api.states || { base: '' };
		var labels = { base: __( 'Normal', TD ), hover: __( 'Hover', TD ), focus: __( 'Focus', TD ) };
		var list = Object.keys( raw ).map( function ( name ) {
			return { name: name, suffix: raw[ name ], label: labels[ name ] || name };
		} );
		EXTRA_STATES.forEach( function ( extra ) {
			if ( ! list.some( function ( s ) { return s.suffix === extra.suffix; } ) ) list.push( extra );
		} );
		/**
		 * Filters the states offered in the Styles panel. Each is
		 * { name, suffix, label }; suffix is a pseudo-class or pseudo-element.
		 *
		 * @param {Array} states States.
		 */
		return api.applyFilters( 'pbb.styles.states', list ).filter( function ( s ) {
			return s && s.name && ( s.suffix === '' || PSEUDO_RE.test( s.suffix ) );
		} );
	}

	// Declarations as editable CSS text.
	function declarationsText( values ) {
		return Object.keys( values ).map( function ( p ) {
			return p + ': ' + values[ p ].value + ( values[ p ].important ? ' !important' : '' ) + ';';
		} ).join( '\n' );
	}

	// The CSS view of one rule: edit its declarations as text. Commits on
	// blur or Cmd/Ctrl+Enter and rewrites the rule to match exactly.
	function CssEditor( props ) {
		var text = declarationsText( props.values );
		var draftState = useState( null );
		var draft = draftState[ 0 ];
		var setDraft = draftState[ 1 ];
		var errorState = useState( '' );
		var key = props.selector + '|' + props.context;
		useEffect( function () { setDraft( null ); errorState[ 1 ]( '' ); }, [ key ] );
		// Commit an unsaved draft to the rule it was written for when the
		// editor unmounts (another element, state or breakpoint selected).
		var pendingCss = useRef( null );
		pendingCss.current = { draft: draft, commit: commit };
		useEffect( function () {
			return function () {
				var p = pendingCss.current;
				if ( p && p.draft !== null ) p.commit();
			};
		}, [] );

		function commit() {
			if ( draft === null || draft === text ) {
				setDraft( null );
				return;
			}
			if ( /[{}]/.test( draft ) ) {
				errorState[ 1 ]( __( 'Write declarations only, without braces. The selector and breakpoint come from the menus above.', TD ) );
				return;
			}
			var parsed = T.parseCss( '_{' + draft + '}' ).rules[ 0 ];
			var next = {};
			( parsed ? parsed.declarations : [] ).forEach( function ( d ) {
				next[ d.property ] = d.value + ( d.important ? ' !important' : '' );
			} );
			var changes = {};
			Object.keys( props.values ).forEach( function ( p ) { if ( ! ( p in next ) ) changes[ p ] = null; } );
			Object.keys( next ).forEach( function ( p ) { changes[ p ] = next[ p ]; } );
			if ( props.onWrite( changes, { exact: true } ) === false ) {
				errorState[ 1 ]( __( 'Some of this can\'t be written. Check for unclosed quotes, comments or semicolons inside values.', TD ) );
				return;
			}
			errorState[ 1 ]( '' );
			setDraft( null );
		}

		var value = draft === null ? text : draft;
		var lines = Math.max( 4, value.split( '\n' ).length + 1 );
		var open = ( props.context ? props.context + ' {\n  ' : '' ) + props.selector + ' {';
		var close = props.context ? '  }\n}' : '}';
		return el( 'div', { className: 'pbv-css-mode' },
			el( 'pre', { className: 'pbv-css-frame', 'aria-hidden': true }, open ),
			el( 'textarea', {
				className: 'pbv-css-text' + ( props.context ? ' is-nested' : '' ),
				value: value,
				rows: lines,
				spellCheck: false,
				'aria-label': sprintf( __( 'CSS declarations for %s', TD ), props.selector ),
				placeholder: 'color: #111;\npadding: 24px;',
				onChange: function ( event ) { setDraft( event.target.value ); },
				onBlur: commit,
				onKeyDown: function ( event ) {
					event.stopPropagation();
					if ( event.key === 'Enter' && ( event.metaKey || event.ctrlKey ) ) {
						event.preventDefault();
						commit();
					} else if ( event.key === 'Escape' ) {
						setDraft( null );
						errorState[ 1 ]( '' );
					} else if ( event.key === 'Tab' && ! event.shiftKey ) {
						event.preventDefault();
						var t = event.target;
						var start = t.selectionStart;
						var next = t.value.slice( 0, start ) + '  ' + t.value.slice( t.selectionEnd );
						setDraft( next );
						window.requestAnimationFrame( function () { t.selectionStart = t.selectionEnd = start + 2; } );
					}
				}
			} ),
			el( 'pre', { className: 'pbv-css-frame', 'aria-hidden': true }, close ),
			errorState[ 0 ]
				? el( 'p', { className: 'pbv-error', role: 'alert' }, errorState[ 0 ] )
				: el( 'p', { className: 'pbv-css-help' }, __( 'Saved when you leave the field, or with Cmd/Ctrl+Enter. Esc discards.', TD ) )
		);
	}

	var DEVICE = { desktop: 'Desktop', tablet: 'Tablet', mobile: 'Mobile' };

	function setDevice( breakpoint ) {
		var device = DEVICE[ breakpoint.name ] || ( breakpoint.width ? 'Mobile' : 'Desktop' );
		var editor = wp.data.dispatch( 'core/editor' );
		if ( editor && typeof editor.setDeviceType === 'function' ) {
			editor.setDeviceType( device );
			return;
		}
		var editPost = wp.data.dispatch( 'core/edit-post' );
		if ( editPost && typeof editPost.__experimentalSetPreviewDeviceType === 'function' ) {
			editPost.__experimentalSetPreviewDeviceType( device );
		}
	}

	function StylesPanel( props ) {
		var ctx = props.ctx;
		var node = props.node;
		var sheet = props.sheet;
		var info = ctx.element;
		var breakpoints = useMemo( breakpointList, [] );
		var states = useMemo( stateList, [] );
		var device = useSelect( function ( select ) {
			var editor = select( 'core/editor' );
			if ( editor && editor.getDeviceType ) return editor.getDeviceType();
			var editPost = select( 'core/edit-post' );
			return editPost && editPost.__experimentalGetPreviewDeviceType ? editPost.__experimentalGetPreviewDeviceType() : 'Desktop';
		}, [] );
		var bpState = useState( 'desktop' );
		var bp = bpState[ 0 ];
		var setBp = bpState[ 1 ];
		var stState = useState( 'base' );
		var stateName = stState[ 0 ];
		var customState = useState( '' );
		var modeState = useState( function () {
			try {
				return window.localStorage.getItem( 'gtPbStylesMode' ) === 'css' ? 'css' : 'visual';
			} catch ( e ) {
				return 'visual';
			}
		} );
		var mode = modeState[ 0 ];
		function setMode( next ) {
			modeState[ 1 ]( next );
			try {
				window.localStorage.setItem( 'gtPbStylesMode', next );
			} catch ( e ) {}
		}
		var targetState = useState( null );
		var searchState = useState( '' );
		var search = searchState[ 0 ].trim().toLowerCase();
		var extraState = useState( { property: '', value: '' } );
		var settings = useSelect( function ( select ) {
			return select( 'core/block-editor' ).getSettings();
		}, [] );

		// Follow the editor's device preview.
		useEffect( function () {
			var match = Object.keys( DEVICE ).filter( function ( k ) { return DEVICE[ k ] === device; } )[ 0 ] || 'desktop';
			var current = breakpoints.filter( function ( b ) { return b.name === bp; } )[ 0 ];
			var currentDevice = current ? ( DEVICE[ current.name ] || ( current.width ? 'Mobile' : 'Desktop' ) ) : 'Desktop';
			if ( currentDevice !== device && breakpoints.some( function ( b ) { return b.name === match; } ) ) {
				setBp( match );
			}
		}, [ device ] );

		var S = window.gtPbShared;
		var sharedState = S ? S.useShared() : null;
		// The latest context, for callbacks that finish after an async request.
		var latestCtx = useRef( ctx );
		latestCtx.current = ctx;
		var sharedForm = useState( null ); // { mode: 'new' | 'copy', title }
		var classes = ( info.attributes[ 'class' ] || '' ).trim().split( /\s+/ ).filter( function ( c ) { return c && CLASS_RE.test( c ); } );
		var targets = classes.map( function ( c ) { return '.' + c; } );
		if ( info.attributes.id && CLASS_RE.test( info.attributes.id ) ) targets.push( '#' + info.attributes.id );
		var preferred = classes.filter( function ( c ) { return T.classCount( props.tree, c ) === 1 && ! ( S && S.slugOf( c ) ); } ).pop();
		var target = targetState[ 0 ] && targets.indexOf( targetState[ 0 ] ) !== -1
			? targetState[ 0 ]
			: ( preferred ? '.' + preferred : targets[ 0 ] || null );

		useEffect( function () { targetState[ 1 ]( null ); }, [ info.id ] );

		var breakpoint = breakpoints.filter( function ( b ) { return b.name === bp; } )[ 0 ] || breakpoints[ 0 ];
		// A shared class (pbb-class-{slug}) is stored site-wide, not in the
		// section CSS. It supports the registered states only.
		var sharedSlug = target && S && target.charAt( 0 ) === '.' ? S.slugOf( target.slice( 1 ) ) : null;
		var sharedRecord = sharedSlug ? S.get( sharedSlug ) : null;
		var registered = api.states || { base: '' };
		// Pseudo selectors this target already has in the CSS, so existing
		// rules such as .card:nth-child(2) can be picked and edited.
		var allStates = sharedSlug ? states.filter( function ( st ) { return st.name in registered; } ) : states.slice();
		if ( target && ! sharedSlug ) {
			var sel = T.normalizeSelector( target );
			sheet.rules.forEach( function ( rule ) {
				T.splitSelectors( rule.selector ).forEach( function ( part ) {
					var norm = T.normalizeSelector( part );
					if ( norm.indexOf( sel ) !== 0 ) return;
					var rest = norm.slice( sel.length );
					if ( rest && PSEUDO_RE.test( rest ) && ! allStates.some( function ( st ) { return st.suffix === rest; } ) ) {
						allStates.push( { name: 'rule' + rest, suffix: rest, label: rest, existing: true } );
					}
				} );
			} );
		}
		var custom = customState[ 0 ].trim();
		var stateDef = stateName === 'custom'
			? { name: 'custom', suffix: PSEUDO_RE.test( custom ) ? custom : '', label: custom }
			: ( allStates.filter( function ( s ) { return s.name === stateName; } )[ 0 ] || allStates[ 0 ] );
		var customInvalid = stateName === 'custom' && custom !== '' && ! PSEUDO_RE.test( custom );
		var selector = target && ! ( stateName === 'custom' && ! stateDef.suffix ) ? target + stateDef.suffix : null;
		var context = contextFor( breakpoint.width );
		var sharedValues = function ( device, stateName ) {
			var out = {};
			var decls = sharedRecord && sharedRecord.rules && sharedRecord.rules[ device ] && sharedRecord.rules[ device ][ stateName ];
			Object.keys( decls || {} ).forEach( function ( p ) { out[ p ] = { value: decls[ p ], important: false }; } );
			return out;
		};
		var values = sharedSlug ? sharedValues( breakpoint.name, stateDef.name ) : ( selector ? T.readDeclarations( sheet, selector, context ) : {} );

		// Where else each property is set for this target, for the dots.
		var elsewhere = {};
		if ( sharedSlug ) {
			breakpoints.forEach( function ( b ) {
				allStates.forEach( function ( st ) {
					Object.keys( sharedValues( b.name, st.name ) ).forEach( function ( prop ) {
						( elsewhere[ prop ] = elsewhere[ prop ] || [] ).push( { bp: b, state: st } );
					} );
				} );
			} );
		} else if ( target ) {
			breakpoints.forEach( function ( b ) {
				states.forEach( function ( s ) {
					var found = T.readDeclarations( sheet, target + s.suffix, contextFor( b.width ) );
					Object.keys( found ).forEach( function ( prop ) {
						( elsewhere[ prop ] = elsewhere[ prop ] || [] ).push( { bp: b, state: s } );
					} );
				} );
			} );
		}

		var computed = null;
		if ( ctx.domElement && breakpoint.width === 0 && stateDef.suffix === '' ) {
			try {
				computed = ctx.domElement.ownerDocument.defaultView.getComputedStyle( ctx.domElement );
			} catch ( e ) {}
		}

		/**
		 * Filters the style control groups in Visual mode.
		 *
		 * @param {Array}  groups  [ { name, label, controls: [ { property, type, options, presets, placeholder } ] } ].
		 * @param {Object} element The selected element.
		 */
		var groups = api.applyFilters( 'pbb.styles.controls', GROUPS, info );
		if ( sharedSlug ) {
			// Shared classes store a checked list of properties.
			groups = groups.map( function ( g ) {
				return Object.assign( {}, g, { controls: g.controls.filter( function ( c ) { return S.allowed( c.property ); } ) } );
			} ).filter( function ( g ) { return g.controls.length; } );
		}
		var known = {};
		groups.forEach( function ( g ) { g.controls.forEach( function ( c ) { known[ c.property ] = true; } ); } );
		var extras = Object.keys( values ).filter( function ( p ) { return ! known[ p ]; } );

		function write( changes, options ) {
			if ( sharedSlug ) {
				if ( ! S.canManage() ) {
					props.notify( __( 'Only administrators can change shared classes.', TD ) );
					return false;
				}
				if ( ! ( stateDef.name in registered ) ) return false;
				var ok = S.setRules( sharedSlug, breakpoint.name, stateDef.name, changes );
				if ( ! ok ) props.notify( __( 'WordPress won\'t save this value in a shared class. Use a hex color, a theme preset or a plain value; functions like rgb(), hsl() and url() only work in the section\'s own CSS.', TD ) );
				return ok;
			}
			if ( ! selector ) return false;
			return ctx.setStyles( selector, context, changes, options );
		}

		// Create a shared class, add it to the element and style it. With
		// copy, the local class's rules for the registered states come along.
		function createShared( title, copyFrom ) {
			if ( ! S || ! title.trim() ) return;
			S.create( title.trim() ).then( function ( record ) {
				var name = S.className( record.slug );
				if ( copyFrom ) {
					breakpoints.forEach( function ( b ) {
						Object.keys( registered ).forEach( function ( stName ) {
							var found = T.readDeclarations( sheet, copyFrom + registered[ stName ], contextFor( b.width ) );
							var map = {};
							Object.keys( found ).forEach( function ( p ) { if ( S.allowed( p ) && ! /url\s*\(/i.test( found[ p ].value ) ) map[ p ] = found[ p ].value; } );
							if ( Object.keys( map ).length ) S.setRules( record.slug, b.name, stName, map );
						} );
					} );
				}
				var now = latestCtx.current;
				if ( ! now || now.element.path.join( '.' ) !== info.path.join( '.' ) || now.element.tag !== info.tag ) {
					props.notify( sprintf( __( 'Created "%s". Select the element again and add it from the Element panel.', TD ), record.title ) );
					sharedForm[ 1 ]( null );
					return;
				}
				var current = ( now.element.attributes[ 'class' ] || '' ).trim().split( /\s+/ ).filter( Boolean );
				now.setAttribute( 'class', current.concat( name ).join( ' ' ) );
				targetState[ 1 ]( '.' + name );
				sharedForm[ 1 ]( null );
				props.notify( sprintf( __( 'Created the shared class "%s".', TD ), record.title ) );
			} ).catch( function () {
				props.notify( __( 'The shared class could not be created.', TD ) );
			} );
		}

		function addClassAndStyle() {
			var name = T.suggestClass( props.tree, node, ctx.css );
			ctx.setAttribute( 'class', classes.concat( name ).join( ' ' ) );
			targetState[ 1 ]( '.' + name );
		}

		// The theme's own palette: the block editor's settings in the editor,
		// the builder's localized theme presets on the frontend builder.
		function themePresets( key, fallback ) {
			var builder = window.mdPbBuilder && window.mdPbBuilder[ key ];
			if ( builder && typeof builder === 'object' ) {
				var list = Array.isArray( builder ) ? builder : ( builder.theme || builder.custom || builder[ 'default' ] || [] );
				if ( list.length ) return list;
			}
			return fallback || [];
		}

		function presetsFor( kind ) {
			if ( kind === 'colors' ) {
				return themePresets( 'themePalette', settings.colors ).slice( 0, 16 ).map( function ( c ) {
					return { label: c.name, value: 'var(--wp--preset--color--' + c.slug + ')', swatch: c.color };
				} );
			}
			if ( kind === 'fontSizes' ) {
				return themePresets( 'themeFontSizes', settings.fontSizes ).slice( 0, 10 ).map( function ( f ) {
					return { label: f.name || f.slug, value: 'var(--wp--preset--font-size--' + f.slug + ')' };
				} );
			}
			return [];
		}

		function control( def ) {
			var prop = def.property;
			var current = values[ prop ] ? values[ prop ].value : '';
			var placeholder = def.placeholder || ( computed ? computed.getPropertyValue( prop ) : '' );
			var spots = ( elsewhere[ prop ] || [] ).filter( function ( x ) { return ! ( x.bp.name === breakpoint.name && x.state.name === stateDef.name ); } );
			var input;
			if ( def.type === 'select' ) {
				var options = [ { label: placeholder ? sprintf( __( 'Default (%s)', TD ), placeholder ) : __( 'Default', TD ), value: '' } ].concat( opts( def.options ) );
				if ( current && def.options.indexOf( current ) === -1 ) options.push( { label: current, value: current } );
				input = el( SelectControl, {
					label: prop,
					hideLabelFromVision: true,
					value: current,
					options: options,
					__nextHasNoMarginBottom: true,
					__next40pxDefaultSize: true,
					onChange: function ( v ) { var c = {}; c[ prop ] = v || null; write( c ); }
				} );
			} else {
				input = el( CommitField, {
					label: prop,
					hideLabel: true,
					value: current,
					placeholder: placeholder,
					list: 'pbv-css-vars',
					live: true,
					onCommit: function ( v ) { var c = {}; c[ prop ] = v.trim() ? v.trim() : null; write( c ); }
				} );
			}
			var presets = def.presets ? presetsFor( def.presets ) : [];
			var media = def.media && ctx.pickImage && el( Button, {
				variant: 'secondary',
				size: 'small',
				icon: icon( 'photo' ),
				className: 'pbv-media-btn',
				onClick: function () {
					ctx.pickImage( function ( image ) {
						var c = {};
						c[ prop ] = 'url("' + image.url.replace( /"/g, '%22' ) + '")';
						write( c );
					} );
				}
			}, __( 'Media library', TD ) );
			return el( 'div', { key: prop, className: 'pbv-style-row' + ( current ? ' is-set' : '' ) },
				el( 'div', { className: 'pbv-style-head' },
					el( 'code', { className: 'pbv-style-prop' }, prop ),
					spots.length > 0 && el( 'span', { className: 'pbv-dots' }, spots.slice( 0, 6 ).map( function ( x, i ) {
						return el( 'button', {
							key: i,
							type: 'button',
							className: 'pbv-dot',
							title: sprintf( __( 'Also set for %1$s, %2$s', TD ), x.bp.label, x.state.label ),
							onClick: function () { setBp( x.bp.name ); stState[ 1 ]( x.state.name ); setDevice( x.bp ); }
						} );
					} ) ),
					current && el( Button, {
						icon: icon( 'arrow-back-up' ),
						size: 'small',
						className: 'pbv-style-reset',
						label: sprintf( __( 'Reset %s', TD ), prop ),
						onClick: function () { var c = {}; c[ prop ] = null; write( c ); }
					} )
				),
				input,
				media,
				presets.length > 0 && el( 'div', { className: 'pbv-presets' }, presets.map( function ( p ) {
					return el( 'button', {
						key: p.value,
						type: 'button',
						className: 'pbv-preset' + ( current === p.value ? ' is-active' : '' ),
						title: p.label,
						'aria-label': p.label,
						style: p.swatch ? { background: p.swatch } : undefined,
						onClick: function () { var c = {}; c[ prop ] = p.value; write( c ); }
					}, p.swatch ? '' : p.label );
				} ) )
			);
		}

		var header = el( 'div', { className: 'pbv-style-bar' },
			el( 'div', { className: 'pbv-seg', role: 'group', 'aria-label': __( 'Breakpoint', TD ) },
				breakpoints.map( function ( b ) {
					return el( 'button', {
						key: b.name,
						type: 'button',
						className: 'pbv-seg-btn' + ( b.name === breakpoint.name ? ' is-active' : '' ),
						'aria-pressed': b.name === breakpoint.name,
						title: b.width ? sprintf( __( '%1$s: up to %2$dpx', TD ), b.label, b.width ) : b.label,
						onClick: function () { setBp( b.name ); setDevice( b ); }
					}, icon( b.name === 'desktop' ? 'device-desktop' : ( b.name === 'tablet' ? 'device-tablet' : 'device-mobile' ) ), el( 'span', null, b.label ) );
				} )
			),
			el( 'div', { className: 'pbv-field-grid' },
				el( SelectControl, {
					label: __( 'State', TD ),
					value: stateName === 'custom' ? 'custom' : stateDef.name,
					options: allStates.map( function ( s ) {
						var set = target && Object.keys( T.readDeclarations( sheet, target + s.suffix, context ) ).length > 0;
						return { label: s.label + ( set ? ' •' : '' ), value: s.name };
					} ).concat( sharedSlug ? [] : [ { label: __( 'Custom…', TD ), value: 'custom' } ] ),
					__nextHasNoMarginBottom: true,
					__next40pxDefaultSize: true,
					onChange: stState[ 1 ]
				} ),
				el( SelectControl, {
					label: __( 'Style', TD ),
					value: target || '',
					disabled: ! targets.length,
					options: targets.length ? targets.map( function ( t ) {
						var count = t.charAt( 0 ) === '.' ? T.classCount( props.tree, t.slice( 1 ) ) : 1;
						var slug = S && t.charAt( 0 ) === '.' ? S.slugOf( t.slice( 1 ) ) : null;
						if ( slug ) {
							var rec = S.get( slug );
							return { label: sprintf( __( 'Shared: %s', TD ), rec ? rec.title : slug ), value: t };
						}
						return { label: t + ( count > 1 ? ' (' + sprintf( _n( '%d element', '%d elements', count, TD ), count ) + ')' : '' ), value: t };
					} ) : [ { label: __( 'No class yet', TD ), value: '' } ],
					__nextHasNoMarginBottom: true,
					__next40pxDefaultSize: true,
					onChange: targetState[ 1 ]
				} )
			),
			stateName === 'custom' && el( 'div', { className: 'pbv-field' },
				el( TextControl, {
					label: __( 'Pseudo-classes and pseudo-elements', TD ),
					placeholder: ':nth-child(2n)::after',
					value: customState[ 0 ],
					help: customInvalid ? __( 'Use pseudo-classes and pseudo-elements only, such as :not(.is-open) or ::before.', TD ) : undefined,
					__nextHasNoMarginBottom: true,
					__next40pxDefaultSize: true,
					onChange: customState[ 1 ],
					onKeyDown: stop
				} )
			),
			el( 'div', { className: 'pbv-seg pbv-seg--mode', role: 'group', 'aria-label': __( 'Editing mode', TD ) },
				[ { name: 'visual', label: __( 'Visual', TD ), icon: 'adjustments' }, { name: 'css', label: 'CSS', icon: 'braces' } ].map( function ( m ) {
					return el( 'button', {
						key: m.name,
						type: 'button',
						className: 'pbv-seg-btn' + ( mode === m.name ? ' is-active' : '' ),
						'aria-pressed': mode === m.name,
						onClick: function () { setMode( m.name ); }
					}, icon( m.icon ), el( 'span', null, m.label ) );
				} )
			),
			el( 'div', { className: 'pbv-style-actions' },
				el( Button, { variant: 'tertiary', size: 'small', icon: icon( 'plus' ), onClick: addClassAndStyle }, __( 'New class', TD ) ),
				S && S.canManage() && el( Button, { variant: 'tertiary', size: 'small', icon: icon( 'world' ), onClick: function () { sharedForm[ 1 ]( { mode: 'new', title: '' } ); } }, __( 'New shared class', TD ) ),
				S && S.canManage() && target && ! sharedSlug && target.charAt( 0 ) === '.' && el( Button, { variant: 'tertiary', size: 'small', icon: icon( 'world' ), onClick: function () { sharedForm[ 1 ]( { mode: 'copy', title: target.slice( 1 ).replace( /[-_]+/g, ' ' ) } ); } }, __( 'Copy to a shared class', TD ) ),
				el( Button, {
					variant: 'tertiary',
					size: 'small',
					icon: icon( 'copy' ),
					disabled: ! Object.keys( values ).length,
					onClick: function () {
						clipboard = {};
						Object.keys( values ).forEach( function ( p ) { clipboard[ p ] = values[ p ].value; } );
						props.notify( sprintf( _n( 'Copied %d style', 'Copied %d styles', Object.keys( clipboard ).length, TD ), Object.keys( clipboard ).length ) );
					}
				}, __( 'Copy', TD ) ),
				el( Button, {
					variant: 'tertiary',
					size: 'small',
					icon: icon( 'clipboard' ),
					disabled: ! clipboard || ! selector,
					onClick: function () { write( Object.assign( {}, clipboard ) ); }
				}, __( 'Paste', TD ) ),
				el( Button, {
					variant: 'tertiary',
					size: 'small',
					isDestructive: true,
					icon: icon( 'eraser' ),
					disabled: ! Object.keys( values ).length,
					onClick: function () {
						var clear = {};
						Object.keys( values ).forEach( function ( p ) { clear[ p ] = null; } );
						write( clear );
					}
				}, __( 'Clear', TD ) )
			),
			sharedForm[ 0 ] && el( 'div', { className: 'pbv-inline-add pbv-shared-form' },
				el( TextControl, {
					label: sharedForm[ 0 ].mode === 'copy' ? __( 'Name for the shared copy', TD ) : __( 'Shared class name', TD ),
					placeholder: __( 'Primary button', TD ),
					value: sharedForm[ 0 ].title,
					__nextHasNoMarginBottom: true,
					__next40pxDefaultSize: true,
					onChange: function ( v ) { sharedForm[ 1 ]( { mode: sharedForm[ 0 ].mode, title: v } ); },
					onKeyDown: function ( event ) {
						event.stopPropagation();
						if ( event.key === 'Enter' ) { event.preventDefault(); createShared( sharedForm[ 0 ].title, sharedForm[ 0 ].mode === 'copy' ? target : null ); }
						if ( event.key === 'Escape' ) sharedForm[ 1 ]( null );
					}
				} ),
				el( Button, { variant: 'primary', __next40pxDefaultSize: true, disabled: ! sharedForm[ 0 ].title.trim(), onClick: function () { createShared( sharedForm[ 0 ].title, sharedForm[ 0 ].mode === 'copy' ? target : null ); } }, __( 'Create', TD ) )
			),
			sharedSlug && el( 'p', { className: 'pbv-style-target pbv-shared-note' },
				icon( 'world' ), ' ',
				sharedRecord
					? sprintf( __( 'Shared class "%s". Changes apply on every page that uses it.', TD ), sharedRecord.title )
					: ( sharedState && sharedState.loaded ? __( 'This shared class no longer exists.', TD ) : __( 'Loading shared class…', TD ) ),
				S && ! S.canManage() ? ' ' + __( 'Only administrators can change it.', TD ) : '',
				S && S.status && sharedSlug && ( function () {
					var state = S.status( sharedSlug );
					var st = { message: S.lastError ? S.lastError( sharedSlug ) : '' };
					if ( state === 'saving' ) return el( 'span', { className: 'pbv-shared-status' }, __( 'Saving…', TD ) );
					if ( state === 'dirty' ) return el( 'span', { className: 'pbv-shared-status' }, __( 'Unsaved', TD ) );
					if ( state === 'error' ) return el( 'span', { className: 'pbv-shared-status is-error', role: 'alert' }, sprintf( __( 'Not saved: %s', TD ), ( st && st.message ) || __( 'the server refused the change', TD ) ) );
					return el( 'span', { className: 'pbv-shared-status' }, __( 'Saved', TD ) );
				} )()
			),
			! sharedSlug && selector && el( 'p', { className: 'pbv-style-target' },
				__( 'Writing to', TD ) + ' ',
				el( 'code', null, ( context ? context + ' { ' : '' ) + selector + ( context ? ' }' : '' ) )
			)
		);

		if ( ! target ) {
			return el( Fragment, null,
				header,
				el( 'p', { className: 'pbv-empty' }, __( 'Styles are written as CSS rules for a class. Give this element a class to style it.', TD ) ),
				el( Button, { variant: 'secondary', onClick: addClassAndStyle }, sprintf( __( 'Add class .%s', TD ), T.suggestClass( props.tree, node, ctx.css ) ) )
			);
		}

		if ( mode === 'css' ) {
			return el( Fragment, null,
				header,
				selector
					? el( CssEditor, { key: info.id + '|' + selector + '|' + context + '|' + ( sharedSlug || '' ), values: values, selector: selector, context: context, onWrite: write } )
					: el( 'p', { className: 'pbv-empty' }, __( 'Enter a pseudo-class or pseudo-element to edit its rule.', TD ) )
			);
		}

		return el( Fragment, null,
			header,
			el( TextControl, {
				label: __( 'Search styles', TD ),
				hideLabelFromVision: true,
				placeholder: __( 'Search styles…', TD ),
				value: searchState[ 0 ],
				__nextHasNoMarginBottom: true,
				__next40pxDefaultSize: true,
				onChange: searchState[ 1 ],
				onKeyDown: stop
			} ),
			groups.map( function ( group ) {
				var controls = group.controls.filter( function ( c ) { return ! search || c.property.indexOf( search ) !== -1 || group.label.toLowerCase().indexOf( search ) !== -1; } );
				if ( ! controls.length ) return null;
				var setCount = controls.filter( function ( c ) { return values[ c.property ]; } ).length;
				return el( PanelBody, {
					key: group.name + ( search ? '-s' : '' ),
					title: group.label + ( setCount ? ' (' + setCount + ')' : '' ),
					initialOpen: !! search || setCount > 0,
					icon: group.icon ? icon( group.icon ) : undefined,
					className: 'pbv-style-group'
				}, controls.map( control ) );
			} ),
			el( PanelBody, { title: __( 'Other declarations', TD ) + ( extras.length ? ' (' + extras.length + ')' : '' ), initialOpen: extras.length > 0, icon: icon( 'braces' ), className: 'pbv-style-group' },
				extras.map( function ( prop ) { return control( { property: prop } ); } ),
				el( 'div', { className: 'pbv-attr-row' },
					el( TextControl, {
						label: __( 'Property', TD ),
						hideLabelFromVision: true,
						placeholder: __( 'property', TD ),
						value: extraState[ 0 ].property,
						__nextHasNoMarginBottom: true,
						__next40pxDefaultSize: true,
						onChange: function ( v ) { extraState[ 1 ]( { property: v, value: extraState[ 0 ].value } ); },
						onKeyDown: stop
					} ),
					el( TextControl, {
						label: __( 'Value', TD ),
						hideLabelFromVision: true,
						placeholder: __( 'value', TD ),
						value: extraState[ 0 ].value,
						list: 'pbv-css-vars',
						__nextHasNoMarginBottom: true,
						__next40pxDefaultSize: true,
						onChange: function ( v ) { extraState[ 1 ]( { property: extraState[ 0 ].property, value: v } ); },
						onKeyDown: stop
					} ),
					el( Button, {
						variant: 'secondary',
						__next40pxDefaultSize: true,
						onClick: function () {
							var p = extraState[ 0 ].property.trim().toLowerCase();
							if ( ! /^-{0,2}[a-z][a-z0-9-]*$/.test( p ) || ! extraState[ 0 ].value.trim() ) return;
							var c = {};
							c[ p ] = extraState[ 0 ].value.trim();
							write( c );
							extraState[ 1 ]( { property: '', value: '' } );
						}
					}, __( 'Add', TD ) )
				)
			),
			el( 'datalist', { id: 'pbv-css-vars' },
				( ( window.mdPageBlockEditor && window.mdPageBlockEditor.cssVariables ) || [] ).slice( 0, 300 ).map( function ( v ) {
					return el( 'option', { key: v, value: 'var(' + v + ')' } );
				} )
			)
		);
	}

	window.gtPbVisualPanels = { Layers: Layers, ElementPanel: ElementPanel, StylesPanel: StylesPanel };
} )( window.wp );
