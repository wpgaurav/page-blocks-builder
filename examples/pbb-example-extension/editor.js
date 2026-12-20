/**
 * Page Blocks Builder Example Extension: editor side.
 */
( function ( wp, pbb ) {
	if ( ! pbb ) {
		return;
	}
	var el = wp.element.createElement;
	var TextControl = wp.components.TextControl;
	var PanelBody = wp.components.PanelBody;

	// 1. A control in the Element panel: edit an image's alt text.
	pbb.registerControl( {
		name: 'pbb-example/alt-text',
		label: 'Alt text',
		isVisible: function ( ctx ) { return ctx.element.tag === 'img'; },
		render: function ( ctx ) {
			return el( TextControl, {
				key: ctx.element.id,
				label: 'Describe the image',
				hideLabelFromVision: true,
				__nextHasNoMarginBottom: true,
				value: ctx.element.attributes.alt || '',
				onChange: function ( value ) { ctx.setAttribute( 'alt', value ); }
			} );
		}
	} );

	// 2. A toolbar button: copy a CSS selector for the selected element.
	pbb.registerElementAction( {
		name: 'pbb-example/copy-selector',
		label: 'Copy CSS selector',
		icon: 'clipboard',
		onClick: function ( ctx ) {
			var cls = ( ctx.element.attributes[ 'class' ] || '' ).trim().split( /\s+/ ).filter( Boolean );
			var selector = cls.length ? '.' + cls.join( '.' ) : ctx.element.tag;
			window.navigator.clipboard && window.navigator.clipboard.writeText( selector );
		}
	} );

	// 3. Labels: show image alt text in the breadcrumb.
	pbb.addFilter( 'pbb.layers.label', 'pbb-example/img-label', function ( label, element ) {
		return element.tag === 'img' && element.attributes.alt ? 'img "' + element.attributes.alt.slice( 0, 24 ) + '"' : label;
	} );

	// 4. A panel at the bottom of the Page Block inspector.
	var Fill = pbb.slots.PbbInspectorBottom.Fill;
	wp.plugins.registerPlugin( 'pbb-example-extension', {
		render: function () {
			return el( Fill, null, function ( props ) {
				return el( PanelBody, { title: 'Example add-on', initialOpen: false },
					el( 'p', null, 'Section: ' + ( props.attributes.name || 'Untitled' ) + ' · mode: ' + props.mode )
				);
			} );
		}
	} );

	// 5. React to selection.
	pbb.addAction( 'pbb.element.selected', 'pbb-example/log', function ( ctx ) {
		if ( window.console ) {
			window.console.debug( '[pbb-example] selected', ctx.label, ctx.rules.length + ' rules' );
		}
	} );
} )( window.wp, window.pbb );
