# Page Blocks Builder hooks

Page Blocks Builder stores each section as HTML, CSS and JavaScript. These hooks let another plugin change how sections render, add design breakpoints, and extend the block editor without editing core files.

PHP hooks use the `gt_pb_` prefix. JavaScript hooks use the `pbb.` namespace on `wp.hooks` and are also reachable through `window.pbb`. Everything below arrived in 4.4.0 unless a version is given.

A complete working extension lives in [`examples/pbb-example-extension`](../examples/pbb-example-extension). Copy that folder into `wp-content/plugins/` to try it.

## Getting started

Register PHP hooks from `gt_pb_loaded`, so your code only runs when Page Blocks Builder is active:

```php
add_action( 'gt_pb_loaded', function ( GT_Page_Blocks_Builder $plugin ) {
	add_filter( 'gt_pb_breakpoints', function ( array $breakpoints ) {
		$breakpoints['small'] = 480;
		return $breakpoints;
	} );
} );
```

Load editor code from `gt_pb_editor_enqueue` with `gt-pb-api` as a dependency. `window.pbb` is ready when your script runs:

```php
add_action( 'gt_pb_editor_enqueue', function () {
	wp_enqueue_script( 'my-pbb-addon', plugins_url( 'editor.js', __FILE__ ), array( 'gt-pb-api', 'wp-element', 'wp-components', 'wp-plugins' ), '1.0.0', true );
} );
```

## PHP actions

| Hook | Arguments | When it fires |
| --- | --- | --- |
| `gt_pb_loaded` | `GT_Page_Blocks_Builder $plugin` | On `plugins_loaded` at priority 20, once the plugin is ready. |
| `gt_pb_init` | `GT_Page_Blocks_Builder $plugin` | On `init`, right after the Page Block type is registered. |
| `gt_pb_editor_enqueue` | `int $post_id` | After the block editor assets are enqueued. |
| `gt_pb_before_render_section` | `array $attributes` | Before a Page Block renders. |
| `gt_pb_after_render_section` | `string $output, array $attributes` | After a Page Block renders. |
| `gt_pb_after_save` | `int $post_id, WP_Post $post, array $blocks` | After a saved post's asset files are written. |
| `gt_pb_block_saved` (3.0.0) | `int $id, array $data, bool $is_new` | After a library block is saved. |
| `gt_pb_block_deleted` (3.0.0) | `int $id` | After a library block is deleted. |

## PHP filters

### Rendering

| Hook | Value | Extra arguments | Notes |
| --- | --- | --- | --- |
| `gt_pb_pre_render_section` | `null` | `array $attributes` | Return a string to replace the section's output and skip its render. |
| `gt_pb_section_css` | `string $css` | `array $attributes` | Section CSS before it is sanitized and printed. |
| `gt_pb_section_js` | `string $js` | `array $attributes` | Section JavaScript before it is printed or queued. |
| `gt_pb_section_html` | `string $html` | `array $attributes` | Section HTML after PHP, formatting and shortcodes, before minifying. Not applied to converted WordPress blocks or linked library sections. |
| `gt_pb_section_output` | `string $output` | `array $attributes` | The complete output: CSS, HTML and inline script. |
| `gt_pb_footer_scripts` | `array $scripts` | | Section scripts printed together in the footer, keyed by hash. |
| `gt_pb_minify` | `bool $minify` | `string $type` | `css`, `js` or `html`. Return false to print code as written. |
| `gt_pb_block_rendered` (3.0.0) | `string $html` | `object $block` | Output of a library block. |
| `gt_pb_main_attributes` | `array $attributes` | `int $post_id` | Extra attributes (class, tabindex, data-*, aria-*) for the PBB templates' `<main>` element. |

### Registration and editor

| Hook | Value | Extra arguments | Notes |
| --- | --- | --- | --- |
| `gt_pb_register_block_args` | `array $args` | | `register_block_type()` arguments. Mirror added attributes with the `pbb.block.attributes` JavaScript filter. |
| `gt_pb_editor_settings` | `array $settings` | `int $post_id` | `window.mdPageBlockEditor`. |
| `gt_pb_workspace_settings` | `array $settings` | `int $post_id` | `window.gtPbEditorWorkspace`. |
| `gt_pb_visual_editing` | `array $settings` | | `enabled` (bool) and `defaultMode` (`visual`, `preview` or `editor`). |
| `gt_pb_builder_remove_style` | `bool $remove` | `string $handle, string $src` | Whether a stylesheet is kept out of the frontend builder's own document. Theme stylesheets, global styles and block styles are removed by default; the preview loads the theme itself. |

### Design

| Hook | Value | Notes |
| --- | --- | --- |
| `gt_pb_breakpoints` | `array<string,int>` | Name to max-width in pixels. `desktop` (0) is always kept. Default: `tablet` 1024, `mobile` 767. |
| `gt_pb_states` | `array<string,string>` | Name to selector suffix, such as `:hover`. `base` is always kept. |
| `gt_pb_style_properties` | `string[]` | CSS properties the design controls may write. Values are still validated. |

### Earlier filters

These predate 4.4.0 and keep working as before.

| Hook | Value | Extra arguments | Notes |
| --- | --- | --- | --- |
| `gt_pb_can_execute_php` | `bool $allowed` | `string $content, string $checksum, bool $trusted` | Whether a section's PHP runs. The default needs the site constant and a matching checksum. |
| `gt_pb_positions` | `array $positions` | | Theme positions library blocks can be placed in. |
| `gt_pb_block_conditions_match` | `bool $match` | `object $block, array $rules` | Final say on a library block's display conditions. |
| `gt_pb_class_scan_content` | `string $content` | | Content scanned for utility classes. |
| `gt_pb_revision_limit` | `int $limit` | | Revisions kept per library block. Default 25. |
| `gt_pb_sections_navigator` | `bool $enabled` | `int $post_id` | The builder's sections navigator. |
| `gt_pb_usage_scan_limit` | `int $limit` | | Posts scanned when counting library block usage. Default 2000. |
| `gt_pb_preview_reveal_enabled` | `bool $enabled` | | Reveal scroll-animated elements in previews. |
| `gt_pb_preview_reveal_classes` | `array $classes` | | Classes the reveal script adds. |
| `gt_pb_preview_reveal_selector` | `string $selector` | | Elements the reveal script targets. |
| `gt_pb_ai_capability` | `string $capability` | | Capability required to use the AI assistant. Default `manage_options`. |
| `gt_pb_ai_history_turns` | `int $turns` | | Conversation turns sent to the AI. Default 6. |
| `gt_pb_ai_history_bytes` | `int $bytes` | | History size limit. Default 60000. |
| `gt_pb_ai_request_timeout` | `int $seconds` | `string $provider` | AI request timeout. Default 120. |
| `gt_pb_ai_debug_enabled` | `bool $enabled` | | Log AI requests. Defaults to `WP_DEBUG`. |
| `gt_pb_ai_debug_log_raw_payload` | `bool $log` | `string $provider, string $label` | Log raw request bodies. |
| `gt_pb_ai_debug_max_length` | `int $length` | `string $provider, string $label` | Logged characters per entry. Default 6000. |

The `gt_page_blocks_builder_post_types` and `gt_page_blocks_builder_preview_*` filters from 2.x also still apply.

## JavaScript: window.pbb

| Member | What it does |
| --- | --- |
| `pbb.addFilter`, `removeFilter`, `applyFilters`, `addAction`, `removeAction`, `doAction` | The `wp.hooks` functions. |
| `pbb.registerControl( def )` | Adds a control to the Element panel of the selected element. Returns an unregister function. |
| `pbb.registerElementAction( def )` | Adds a button to the selected element's toolbar. Returns an unregister function. |
| `pbb.getControls( ctx )`, `pbb.getElementActions( ctx )` | Registered items, filtered by `isVisible( ctx )` when you pass `ctx`. |
| `pbb.slots` | `PbbInspectorTop`, `PbbInspectorBottom`, `PbbElementPanel` and `PbbElementToolbar`, each `{ Slot, Fill }`. |
| `pbb.store` | `'gt-pb/visual'`, the data store holding the selected element. |
| `pbb.breakpoints`, `pbb.states` | The filtered PHP values. |
| `pbb.version` | Plugin version. |

### Control and action definitions

```js
pbb.registerControl( {
	name: 'my-addon/alt-text',          // unique: lowercase, digits, / _ -
	label: 'Alt text',                  // heading above the control
	priority: 10,                       // lower renders first
	isVisible: ( ctx ) => ctx.element.tag === 'img',
	render: ( ctx ) => wp.element.createElement( wp.components.TextControl, {
		value: ctx.element.attributes.alt || '',
		onChange: ( value ) => ctx.setAttribute( 'alt', value ),
	} ),
} );

pbb.registerElementAction( {
	name: 'my-addon/copy-selector',
	label: 'Copy CSS selector',
	icon: 'clipboard',
	onClick: ( ctx ) => navigator.clipboard.writeText( ctx.element.tag ),
} );
```

### The element context (ctx)

Controls, actions, slot fills and the `pbb.element.selected` action receive the same object, in the block editor and in the frontend builder. In the builder, `clientId` is the section's uid, and the `PbbInspector*` slots and the `gt-pb/visual` store selection are not used. `window.gtPbVisualContext.create()` builds the context for both hosts.

Controls and actions registered with `pbb.registerControl()` and `pbb.registerElementAction()` appear in both.

| Property | Description |
| --- | --- |
| `clientId`, `attributes` | The Page Block. |
| `element` | `{ id, tag, path, attributes, canEditText }`. `path` is the element's position among element children, from the section root. |
| `label` | Display label, such as `h1.hero__title`. |
| `domElement` | The element on the canvas. Read it; don't change it. |
| `rules` | Section CSS rules that match: `{ selector, fullSelector, context, declarations, offset }`. |
| `setAttribute( name, value )` | Sets an attribute in the HTML. `null` removes it. Event handler attributes are refused. |
| `setAttributes( map )` | Several attributes in one edit and one undo step. |
| `replaceImage()` | Opens the media library and replaces an `<img>`: `src`, `width`, `height`, a `wp-image-{id}` class, and `alt` when it's empty. Removes stale `srcset` and `sizes`. |
| `pickImage( done, options )` | Opens the media library for one image and calls `done( { id, url, alt, width, height, full } )` with the large size, or full when there's no large size. |
| `setText( text )`, `setInnerHtml( html )` | Replace the element's content. |
| `renameTag( tag )`, `remove()`, `duplicate()`, `move( -1 or 1 )`, `wrap( tag, attributes )`, `insertAfter( html )` | Structural edits. |
| `relocate( targetPath, position )` | Moves the element `before` or `after` another element, or `inside` it as the last child. |
| `css` | The section CSS. |
| `setStyles( selector, context, changes, options )` | Writes declarations to the section CSS. `context` is `''` or an at-rule such as `@media (max-width: 767px)`; `changes` maps a property to a value, or to `null` to remove it. Edits the matching rule in place, or adds one: base rules before the first `@media` block, media blocks from widest to narrowest. An existing `!important` is kept unless `options.exact` is true. |
| `select( path )` | Selects another element. |
| `editCode( offset, tab )` | Opens the code view at a source offset; `tab` is `html`, `css` or `js`. |

Each edit rewrites only the affected range of the section's HTML and returns `true`, or `false` when it can't be mapped to one place in the code. The editor's Undo reverses it.

### Slot fills

Fills receive `fillProps` as the argument of a function child:

```js
const { Fill } = pbb.slots.PbbInspectorBottom;
wp.plugins.registerPlugin( 'my-addon', {
	render: () => wp.element.createElement( Fill, null, ( props ) =>
		wp.element.createElement( wp.components.PanelBody, { title: 'My add-on' }, props.attributes.name )
	),
} );
```

`PbbInspectorTop` and `PbbInspectorBottom` get `{ clientId, attributes, setAttributes, mode }`. `PbbElementPanel` and `PbbElementToolbar` get the element context.

### JavaScript filters

| Hook | Value | Extra arguments | Notes |
| --- | --- | --- | --- |
| `pbb.block.attributes` | attribute definitions | | Runs before the block registers. Mirror `gt_pb_register_block_args`. |
| `pbb.block.defaultMode` | `'visual'`, `'preview'` or `'editor'` | block attributes | The mode a section opens in. |
| `pbb.visual.isEligible` | boolean | block attributes | Whether a section can open in Visual mode. PHP, linked, converted and wpautop sections can't by default. |
| `pbb.layers.label` | string | element | Element labels in the breadcrumb, canvas and inspector. |
| `pbb.patch.html` | new HTML string | `{ before, path, clientId, operation }` | The HTML a visual edit is about to save. Return the old HTML to cancel. |
| `pbb.patch.css` | new CSS string | `{ before, clientId, selector, context, changes }` | The CSS a style edit is about to save. Return the old CSS to cancel. |
| `pbb.styles.controls` | control groups | element | Groups in the Styles panel: `[ { name, label, icon, controls: [ { property, type, options, presets, placeholder } ] } ]`. `type` is `select` or text; `presets` is `colors` or `fontSizes`. |
| `pbb.styles.states` | states | | States in the Styles panel: `[ { name, suffix, label } ]`. `suffix` must be pseudo-classes and pseudo-elements, such as `:hover` or `::before`. |
| `pbb.insert.elements` | presets | `{ node, html, css }` | Elements in the inserter: `{ name, label, icon, html, base, css, media }`. In `html` and in `css` selectors, `{c}` becomes a unique class made from `base`. `css` maps a selector to declarations. `media: true` opens the media library and inserts an `<img>`. |
| `pbb.inspector.tagOptions` | tag names | element | Tags offered in the Element panel's HTML tag menu. |
| `pbb.inspector.attributeSuggestions` | attribute names | element | Suggestions for the Element panel's Add an attribute field. |

### JavaScript actions

| Hook | Arguments | When it fires |
| --- | --- | --- |
| `pbb.api.ready` | `window.pbb` | Once the API is defined. |
| `pbb.element.selected` | element context | An element is selected on the canvas. |
| `pbb.element.changed` | `{ clientId, before, after, path, operation }` | A visual edit changed the section HTML. |
| `pbb.styles.changed` | `{ clientId, before, after, selector, context, changes }` | A style edit changed the section CSS. |
| `pbb.sharedClass.changed` | record | A shared class's rules changed in the editor. They save after a short pause. |
| `pbb.sharedClass.error` | `error, slug` | Saving a shared class failed. A conflict (`pbb_class_conflict`) reloads the classes. |

### Reading the selection

```js
const { clientId, path, tag } = wp.data.select( 'gt-pb/visual' ).getSelection();
wp.data.dispatch( 'gt-pb/visual' ).selectElement( clientId, [ 0, 1 ], 'h2' );

// The code panel: open it with the cursor at a source offset.
wp.data.dispatch( 'gt-pb/visual' ).setDock( true, { tab: 'css', offset: 120 } );
const { open } = wp.data.select( 'gt-pb/visual' ).getDock();
```

## Shared classes

A shared class is a `gt_pbb_class` record. Elements use it as `pbb-class-{slug}`, and the frontend prints its CSS only on pages where a section, or a block's class name, uses it. Its rules are `{ breakpoint: { state: { property: value } } }` for the registered states, limited to the `gt_pb_style_properties` list; values can't contain `url()`, `!important` or braces. Only administrators can create or change one.

`window.gtPbShared` exposes `load()`, `records()`, `get( slug )`, `className( slug )`, `slugOf( name )`, `classesIn( html )`, `compile( record )`, `cssFor( html )`, `setRules( slug, breakpoint, state, changes )`, `create( title )`, `canManage()`, `allowed( property )`, `subscribe( fn )` and the React hook `useShared()`.

## Source tree helpers

`window.gtPbSourceTree` parses HTML and CSS with exact source offsets. Visual mode uses it for every edit, and extensions can use it too:

- `parse( html )` returns `{ html, root, nodes }`, where each element has `tag`, `attrs`, `openStart`, `openEnd`, `closeStart`, `closeEnd`, `children` and `path`.
- `findByPath( tree, path )`, `getAttribute( node, name )`, `canEditText( node )`, `label( node )`.
- `patch.setAttribute`, `setText`, `setInnerHtml`, `renameTag`, `remove`, `duplicate`, `move`, `wrap`, `insertAfter`, each `( tree, node, ... )`. Each returns `{ html, path }`, or `null` when the edit can't be made safely.
- `parseCss( css )` returns style rules with selector and declaration offsets and their `@media` or `@supports` context. `rulesForElement( sheet, domElement )` lists the rules that match an element.
- `readDeclarations( sheet, selector, context )` returns the declarations in effect for a selector in one context. `setDeclarations( css, { selector, context }, changes )` writes them and returns the new CSS, or `null` for an unsafe value.
- `patch.insertInside( tree, node, html )` and `patch.append( tree, html )` add markup as an element's last child or at the end of the section. `nodeAt( tree, offset )` returns the innermost element at a source offset.
- `relocate( tree, node, target, position )` moves a node across parents. `suggestClass( tree, node, css )` returns an unused, readable class such as `hero__title`. `classCount( tree, name )` counts the elements carrying a class.
