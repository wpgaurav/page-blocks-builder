/**
 * Visual mode element inserter: common elements, media library images and
 * pasted HTML, inserted into the section's HTML source.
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
	var useState = wp.element.useState;
	var __ = wp.i18n.__;
	var Dropdown = wp.components.Dropdown;
	var ToolbarButton = wp.components.ToolbarButton;
	var Button = wp.components.Button;
	var TD = 'page-blocks-builder';

	function icon( name ) {
		return el( 'span', { className: 'gt-pb-ui-icon pbv-icon', 'data-icon': name, 'aria-hidden': true } );
	}

	function uniqueClass( base, html, css ) {
		var taken = html + '\n' + css;
		var name = base;
		for ( var i = 2; new RegExp( '(^|[\\s."\'])' + name.replace( /[-_]/g, '\\$&' ) + '(?![\\w-])' ).test( taken ); i++ ) {
			name = base + '-' + i;
		}
		return name;
	}

	// Each preset returns { html, css } where css maps a selector to
	// declarations. {c} in html and css keys becomes a unique class.
	function t( text ) {
		return T.escapeText( text );
	}

	var PRESETS = [
		{ name: 'section', label: __( 'Section', TD ), icon: 'section', base: 'pb-section',
			html: '<section class="{c}">\n  <h2>' + t( __( 'Section title', TD ) ) + '</h2>\n  <p>' + t( __( 'Write something here.', TD ) ) + '</p>\n</section>',
			css: { '.{c}': { padding: '64px 24px' } } },
		{ name: 'container', label: __( 'Container', TD ), icon: 'square', base: 'pb-container',
			html: '<div class="{c}"></div>',
			css: { '.{c}': { 'max-width': '1100px', margin: '0 auto', padding: '0 24px' } } },
		{ name: 'grid', label: __( 'Grid', TD ), icon: 'layout-grid', base: 'pb-grid',
			html: '<div class="{c}">\n  <div>' + t( __( 'One', TD ) ) + '</div>\n  <div>' + t( __( 'Two', TD ) ) + '</div>\n  <div>' + t( __( 'Three', TD ) ) + '</div>\n</div>',
			css: { '.{c}': { display: 'grid', 'grid-template-columns': 'repeat(auto-fit, minmax(240px, 1fr))', gap: '24px' } } },
		{ name: 'row', label: __( 'Row', TD ), icon: 'arrows-horizontal', base: 'pb-row',
			html: '<div class="{c}">\n  <div>' + t( __( 'One', TD ) ) + '</div>\n  <div>' + t( __( 'Two', TD ) ) + '</div>\n</div>',
			css: { '.{c}': { display: 'flex', 'flex-wrap': 'wrap', 'align-items': 'center', gap: '16px' } } },
		{ name: 'heading', label: __( 'Heading', TD ), icon: 'heading', html: '<h2>' + t( __( 'Heading', TD ) ) + '</h2>' },
		{ name: 'paragraph', label: __( 'Paragraph', TD ), icon: 'pilcrow', html: '<p>' + t( __( 'Write something here.', TD ) ) + '</p>' },
		{ name: 'link', label: __( 'Link', TD ), icon: 'link', html: '<a href="#">' + t( __( 'Link text', TD ) ) + '</a>' },
		{ name: 'button', label: __( 'Button', TD ), icon: 'click', base: 'pb-button',
			html: '<a class="{c}" href="#">' + t( __( 'Get started', TD ) ) + '</a>',
			css: { '.{c}': { display: 'inline-block', padding: '12px 20px', 'border-radius': '4px', background: '#111', color: '#fff', 'text-decoration': 'none' } } },
		{ name: 'image', label: __( 'Image', TD ), icon: 'photo', media: true },
		{ name: 'list', label: __( 'List', TD ), icon: 'list', html: '<ul>\n  <li>' + t( __( 'First item', TD ) ) + '</li>\n  <li>' + t( __( 'Second item', TD ) ) + '</li>\n  <li>' + t( __( 'Third item', TD ) ) + '</li>\n</ul>' },
		{ name: 'quote', label: __( 'Quote', TD ), icon: 'article', html: '<blockquote>\n  <p>' + t( __( 'A quote worth reading.', TD ) ) + '</p>\n</blockquote>' },
		{ name: 'divider', label: __( 'Divider', TD ), icon: 'separator-horizontal', html: '<hr>' },
		{ name: 'field', label: __( 'Form field', TD ), icon: 'forms', html: '<label>' + t( __( 'Email', TD ) ) + ' <input type="email" name="email" autocomplete="email"></label>' }
	];

	function build( preset, html, css ) {
		var cls = preset.base ? uniqueClass( preset.base, html, css ) : '';
		var markup = String( preset.html || '' ).replace( /\{c\}/g, cls );
		var rules = null;
		if ( preset.css ) {
			rules = {};
			Object.keys( preset.css ).forEach( function ( sel ) {
				rules[ sel.replace( /\{c\}/g, cls ) ] = preset.css[ sel ];
			} );
		}
		return { html: markup, css: rules };
	}

	function Inserter( props ) {
		var whereState = useState( 'after' );
		var pasteState = useState( '' );
		var where = props.node ? whereState[ 0 ] : 'end';
		var canInside = props.node && ! T.isVoid( props.node.tag ) && props.node.closeStart !== null && ! /^(script|style|textarea|title|noscript|iframe|xmp|noembed|noframes|plaintext|template)$/.test( props.node.tag );
		if ( where === 'inside' && ! canInside ) where = 'after';

		/**
		 * Filters the elements offered by the Visual mode inserter. Each is
		 * { name, label, icon, html, base, css, media }. In html and css
		 * selectors, {c} becomes a unique class built from base.
		 *
		 * @param {Array}  presets Presets.
		 * @param {Object} context { node, html, css }.
		 */
		var presets = api.applyFilters( 'pbb.insert.elements', PRESETS, { node: props.node, html: props.tree.html, css: props.css } );

		function insert( preset, close ) {
			if ( preset.media ) {
				var picker = ( window.gtPbVisualContext && window.gtPbVisualContext.pickImage ) || ( window.gtPbVisual && window.gtPbVisual.pickImage );
				var opened = picker && picker( function ( image ) {
					var markup = '<img src="' + T.escapeAttr( image.url ) + '" alt="' + T.escapeAttr( image.alt ) + '"' +
						( image.width && image.height ? ' width="' + image.width + '" height="' + image.height + '"' : '' ) +
						' class="wp-image-' + image.id + '" loading="lazy" decoding="async">';
					props.onInsert( markup, where, null );
				} );
				if ( opened ) close();
				return;
			}
			var made = build( preset, props.tree.html, props.css );
			props.onInsert( made.html, where, made.css );
			close();
		}

		return el( Dropdown, {
			popoverProps: { placement: 'bottom-start' },
			contentClassName: 'pbv-inserter-popover',
			renderToggle: function ( toggle ) {
				return el( ToolbarButton, {
					icon: icon( 'plus' ),
					label: __( 'Insert an element', TD ),
					onClick: toggle.onToggle,
					'aria-expanded': toggle.isOpen
				} );
			},
			renderContent: function ( dropdown ) {
				return el( 'div', { className: 'pbv-inserter', onKeyDown: function ( e ) { if ( e.key !== 'Escape' ) e.stopPropagation(); } },
					props.node && el( 'div', { className: 'pbv-seg', role: 'group', 'aria-label': __( 'Where to insert', TD ) },
						[ { name: 'after', label: __( 'After', TD ) }, { name: 'inside', label: __( 'Inside', TD ), disabled: ! canInside }, { name: 'end', label: __( 'At the end', TD ) } ].map( function ( w ) {
							return el( 'button', {
								key: w.name,
								type: 'button',
								className: 'pbv-seg-btn' + ( where === w.name ? ' is-active' : '' ),
								'aria-pressed': where === w.name,
								disabled: w.disabled,
								onClick: function () { whereState[ 1 ]( w.name ); }
							}, w.label );
						} )
					),
					el( 'div', { className: 'pbv-inserter-grid' },
						presets.map( function ( preset ) {
							return el( 'button', {
								key: preset.name,
								type: 'button',
								className: 'pbv-inserter-item',
								onClick: function () { insert( preset, dropdown.onClose ); }
							}, icon( preset.icon || 'code' ), el( 'span', null, preset.label ) );
						} )
					),
					el( 'label', { className: 'pbv-field-label', htmlFor: 'pbv-paste-html' }, __( 'Paste HTML', TD ) ),
					el( 'textarea', {
						id: 'pbv-paste-html',
						className: 'pbv-paste',
						rows: 4,
						spellCheck: false,
						placeholder: '<div class="card">…</div>',
						value: pasteState[ 0 ],
						onChange: function ( e ) { pasteState[ 1 ]( e.target.value ); }
					} ),
					el( Button, {
						variant: 'primary',
						disabled: ! pasteState[ 0 ].trim(),
						onClick: function () {
							props.onInsert( pasteState[ 0 ].trim(), where, null );
							pasteState[ 1 ]( '' );
							dropdown.onClose();
						}
					}, __( 'Insert HTML', TD ) )
				);
			}
		} );
	}

	window.gtPbVisualInsert = { Inserter: Inserter, presets: PRESETS };
} )( window.wp );
