# Element-level editing over code, and an open hooks API

Page Blocks Builder stays HTML, CSS and JavaScript first. A section's code remains the only stored source. The change is in the editor: every element inside that code becomes selectable, inspectable and editable on the Gutenberg canvas, in a layers tree and in the inspector, the way Unblock, GenerateBlocks and Kadence Blocks let you work. Every visual edit is written back into the section's HTML or CSS as a precise patch, so the code never drifts from what the editor shows. The plugin also opens up through documented PHP and JavaScript hooks.

This builds on [2026-12-03-gutenberg-visual-builder.md](2026-12-03-gutenberg-visual-builder.md), which already shipped the workspace preview, source-mapped inline edits and scoped design controls.

## Principles

- **Code is the truth.** Post content stores `gt-page-block` blocks with `content`, `css` and `js`, exactly as today. There is no second storage format, no element blocks in post content and no site-wide style store.
- **Every visual action is a code edit.** Selecting an element highlights its source range. Changing a tag, attribute, class, text or style rewrites that range or the matching CSS rule. The code dock shows the change as it happens, and Undo reverses it.
- **Hand-written code survives.** Patches touch only the node or declaration being edited. Formatting, comments, ordering and unknown syntax elsewhere stay byte-for-byte. If an edit can't be mapped to one safe range, the editor says so and opens the code at that spot.
- **CSS stays per page.** Styles live in the section's CSS and load through the existing per-page loader, so pages keep their small stylesheets.

## Benchmarks: what to match

| Plugin | What it does well | What PBB takes |
| --- | --- | --- |
| Unblock 1.2.0 (audited on gauravtiwari.org) | Every HTML element is selectable on the canvas. List View labels by tag (Section, Div, Heading, Anchor, SVG). Breadcrumb trail. Inspector with HTML tag, id, class, any attribute, dynamic data buttons. Styles by breakpoint with searchable Layout, Sizing, Spacing, Borders, Typography, Background, Effects, Visibility panels. Bottom code dock with the selected element's HTML, CSS and JS. | The element tree, the inspector layout, the code dock, search-to-control. Not its site-wide CSS store, which pushed product pages to 250 to 390 KB of CSS. |
| GenerateBlocks 2 | CSS-first styles with real selectors, responsive and state at-rules, global styles (shared classes), CSS mode, dynamic tags, query loops. | Styles written as real CSS rules on real selectors, a states menu (hover, focus, `::before`), shared classes, dynamic tags. |
| Kadence Blocks | Fast responsive controls (per-device toggles on each control), copy and paste styles, a large design library, rich typography and color pickers tied to theme presets. | Per-control device toggles, copy and paste styles between elements, theme preset swatches, a starter section library. |

## The editing model

1. **Live canvas.** Each `gt-page-block` renders its HTML as real DOM inside the editor iframe, not a `srcdoc` frame. Its CSS is injected into the iframe. JavaScript stays off on the canvas. An **Interact** toggle runs it in the sandboxed full preview that already exists.
2. **Parse with source offsets.** The block parses its HTML into a node tree that records each node's start and end offsets and its attribute ranges. `preview-dom.js` already does part of this and is the starting point. CSS is parsed into rules with ranges, `@media` and state context.
3. **Select.** Click any element on the canvas, or in the Layers tree, to select it. Selection shows an outline, a tag label, a breadcrumb and a small toolbar (parent, duplicate, move up and down, wrap, delete, edit code).
4. **Layers tree.** A navigator in the block sidebar and in the workspace lists sections and their elements with tag-based labels and icons, drag to reorder, keyboard navigation and search. Core List View keeps listing the blocks, and each section row expands into its layers.
5. **Inspector.** In the block sidebar, for the selected element:
   - **Element:** tag picker, id, classes as chips (with a shared class marker), any attribute, link and media pickers, alt text.
   - **Styles:** a target picker (this element's own class, an existing class, or a new one), breakpoint and state pickers, then searchable panels for Layout, Sizing, Spacing, Typography, Background, Borders, Effects, Position and Visibility, with per-control device toggles, theme presets, and copy and paste styles.
   - **Code:** the element's outer HTML, the CSS rules that match it, and the section's JS.
6. **Write back.** Text typed on the canvas, an attribute change or a tag change patches the HTML range. A style change edits the declaration in the matching rule, or adds a rule for the element's class inside the right `@media` block for the breakpoint. If the element has no class, PBB adds a readable one (`hero__title`, falling back to `pb-el-xxxx`) to the HTML and writes the rule against it.
7. **Code dock.** A resizable bottom panel in the parent document with HTML, CSS and JS for the selected section, scrolled to and highlighting the selected element and its rules. Editing code there re-parses and keeps the selection when the node still exists.
8. **Insert.** An element inserter (div, section, heading, text, link, button, image, list, grid, flex row, SVG, form field, and saved snippets) inserts HTML at the selected position. Pasting HTML inserts it as-is. Starter sections come from the existing library.

## What to build, and what to skip

| Feature | PBB route |
| --- | --- |
| Element selection, layers, inspector, code dock | Build, as above. |
| Styles | Real CSS rules in the section CSS. Shared classes as a library of CSS snippets that print only where their class is used, through the existing class scan. |
| Dynamic data | Keep PHP sections, add `{{ }}`-free dynamic tags as attributes (`data-pb-bind="post.title"`) resolved on render through binding sources, so the HTML stays valid and readable. |
| Loops and conditions | A loop wrapper attribute (`data-pb-loop`) rendered by PHP from query args, and the existing block conditions extended to single elements. |
| Components | Linked library sections (already supported) plus synced patterns. |
| History | WordPress revisions plus the editor's Undo. |
| Abilities | `gt-pb/*` abilities on the Abilities API, extending `class-agent.php`, that take a section and a node path or selector. |
| Unblock's site-wide CSS store, Twig engine, remote library, SEO and multilingual bridges | Skip. |

Unblock is GPL-3.0-or-later and ships compiled editor bundles without source. PBB is GPL-2.0-or-later. Build these ideas in PBB's own code rather than copying Unblock files.

## The hooks API

PHP keeps the `gt_pb_` prefix and JavaScript uses the `pbb.` namespace on `wp.hooks`. `docs/hooks.md` lists each hook with its arguments, the version it arrived in and an example. Unit tests check that each documented hook still fires.

**PHP lifecycle:** `gt_pb_loaded` (with the plugin instance), `gt_pb_init`, `gt_pb_editor_enqueue`, `gt_pb_frontend_enqueue`.

**PHP rendering:** `gt_pb_section_html`, `gt_pb_section_css`, `gt_pb_section_js` (filters before output), `gt_pb_before_render_section` and `gt_pb_after_render_section` (actions), `gt_pb_allowed_tags`, `gt_pb_sanitize_attribute`, the existing `gt_pb_block_rendered`.

**PHP styles:** `gt_pb_breakpoints` (name, label, media query, shared by PHP and JS), `gt_pb_states`, `gt_pb_style_properties`, `gt_pb_compiled_css`, `gt_pb_css_compiled`, `gt_pb_shared_class_rules`.

**PHP data and logic:** `gt_pb_binding_sources`, `gt_pb_binding_value`, `gt_pb_condition_types`, `gt_pb_condition_result`, `gt_pb_loop_query_args`.

**PHP storage:** `gt_pb_before_save` and `gt_pb_after_save` (actions, alongside `gt_pb_block_saved` and `gt_pb_block_deleted`), `gt_pb_rest_response`, `gt_pb_abilities`.

**JavaScript filters:** `pbb.layers.label`, `pbb.layers.icon`, `pbb.inspector.tagOptions`, `pbb.inspector.attributeSuggestions`, `pbb.styles.controls`, `pbb.styles.breakpoints`, `pbb.styles.ruleTarget`, `pbb.insert.elements`, `pbb.patch.html`, `pbb.patch.css`, `pbb.codeDock.panes`.

**JavaScript actions:** `pbb.element.selected`, `pbb.element.changed`, `pbb.styles.changed`, `pbb.workspace.ready`.

**Slots:** `PbbInspectorTop`, `PbbInspectorBottom`, `PbbStylesPanel`, `PbbElementToolbar`, `PbbCodeDockToolbar`.

**Registry:** `window.pbb.registerControl()`, `registerBindingSource()`, `registerElementPreset()` and `registerCondition()`, so an add-on adds a style control, a data source, an insertable element or a condition in a few lines.

**Proof:** `examples/pbb-example-extension`, a separate plugin that adds a breakpoint, a style control, a binding source, a condition, an insertable element and an inspector panel through the API alone. The integration tests activate it.

## Phases

Phases 1 and 2 are built (4.4.0, unreleased): the hooks, `docs/hooks.md`, the example add-on, `assets/js/source-tree.js`, `assets/js/visual-canvas.js` and `assets/js/pbb-api.js`.

1. **Hooks foundation.** Add the lifecycle, rendering, style and save hooks to the current code, the JavaScript hook points in the block editor and workspace, `docs/hooks.md`, and the example add-on. Ships on its own as a minor release.
2. **Live canvas and selection.** Render section HTML as DOM in the editor iframe with its CSS, the HTML and CSS parsers with offsets, click-to-select, outline, breadcrumb, element toolbar and inline text editing written back to the HTML.
3. **Layers and inspector.** The layers tree, the Element panel, and the Styles panel with breakpoints, states, per-control device toggles, presets, and copy and paste, all patching the section CSS.
4. **Code dock and inserter.** The bottom dock synced to selection, the element inserter, paste as HTML, and shared classes.
5. **Dynamic content.** Binding sources, loop and condition attributes rendered on the server, and an Unblock importer that turns `unblock/element` trees and their selector CSS back into `gt-page-block` HTML and CSS, so the 23 product pages can return to PBB and Unblock can be removed.
6. **Abilities.** Agent abilities that read and patch sections by node path or selector.

## Release gates

- A no-op select, inspect and deselect leaves `content`, `css` and `js` byte-for-byte unchanged.
- Each inspector change produces the minimal diff in the code dock, and Undo restores the exact previous bytes.
- Existing pages render byte-for-byte as before on the frontend.
- CSS per page stays at or under today's PBB baseline.
- Canvas, full preview and frontend match at 390, 768 and 1440px.
- Every documented hook fires in tests, and the example add-on works with no core edits.
