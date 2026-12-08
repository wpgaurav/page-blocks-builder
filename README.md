# Page Blocks Builder

[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?style=flat&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/gauravtiwari)

Build, reuse, and place custom HTML/CSS/JS sections anywhere in WordPress — through a visual Gutenberg block, a full-page frontend builder, a reusable block library, theme regions, a shortcode, and a REST API. Works with any theme; pairs especially well with a minimal "blank hybrid" theme that delegates its layout to Page Blocks regions.

Originally part of Marketers Delight's Page Blocks dropin (2018–2026, © Kolakube), now a standalone plugin.

**Requires:** WordPress 6.0+, PHP 8.1+ · **Current version:** 4.3.2

---

## What's in the box

| Area | What you get |
|---|---|
| **Gutenberg block** | `gt-page-block/page-block` — an HTML/CSS/JS section with a live, theme-styled preview right in the editor |
| **Visual builder** | Direct canvas editing with native WordPress blocks, drag/resize, snapping, and an in-place Visual/Code switch |
| **Library** | Reusable blocks stored in a custom table, managed in a card-grid admin panel |
| **Theme building** | Assign library blocks to theme regions/hooks; themes render them with one function call |
| **Shortcode** | `[page_block id="…"]` / `[page_block slug="…"]` |
| **REST API** | `pbb/v1` — full CRUD, duplicate, and server-render endpoints |
| **WP-CLI** | `wp gt-pb migrate-blocks` (block names) and `wp gt-pb migrate-library` (dropin library import) |

---

## The Page Block (block editor)

Insert **Page Block** (category: *Page Blocks*) into any post or page.

### Preview mode (default when the block has content)
- Renders your section in an **auto-sizing iframe** with the active theme's stylesheet, so the canvas shows what visitors will see.
- Header bar with HTML/CSS/JS/PHP badges and quick actions.
- **Responsive presets**: desktop / tablet (768px) / mobile (390px).
- **Dark-scheme toggle**: sets `data-theme="dark"` inside the preview document (works with themes that support that convention).
- **Save to library** (admins): promote the inline block to a reusable library block.
- When *Execute PHP* or *wpautop* is enabled, the preview is **server-rendered**, so PHP output previews accurately.

### Code mode
- Three CodeMirror tabs (HTML / CSS / JS) with line numbers, code folding, bracket matching, undo/redo isolation from Gutenberg, and `Tab` indentation.
- **Theme class autocompletion**: type `class="…"` in the HTML tab and press `Ctrl/Cmd+Space` — suggestions are scanned from your active theme's stylesheets.
- Automatic PHP syntax mode when the HTML contains `<?php`.
- **Collapsible live preview pane** beneath the editor, re-rendering ~400ms after you stop typing, with the same viewport/dark controls.
- Copy button for the active tab.

### Browse library
The block toolbar's **Browse library** button opens a searchable modal of published library blocks, with two ways to use one:

- **Copy code** — pulls the block's full code and settings into this Page Block. The copy is independent from then on.
- **Link** — points this Page Block at the library row (`blockId`). The code stays in one place and every linked placement updates together.

### Linked blocks
A Page Block with a non-zero `blockId` renders the library row instead of its own attributes, and the editor reflects that:

- The header bar shows the **library block's title, ID, and badges**, not the block's own (empty) code.
- The preview comes from the library's `/render` route, so PHP, shortcodes, and `wpautop` run exactly as they will on the front end.
- The HTML/CSS/JS editors are **hidden**, and the inspector's settings are read-only — edits there would be discarded at render time.
- **Edit in library** opens the source block; **Change** re-points the link; **Unlink** copies the library code into this block's own attributes and drops the reference.
- A link whose target is missing or unpublished is called out in place, rather than silently rendering nothing.

Blocks migrated from the Marketers Delight dropin arrive already linked, so this is how those sections appear.

### Block settings (inspector)
- **JavaScript Location**: footer (default) or inline.
- **WordPress formatting (wpautop)**: run content through `the_content`-style formatting.
- **Execute PHP code**: run PHP in the block's HTML on the front end (see [Security](#security-notes)).

On a linked block these mirror the library row and are disabled — unlink to control them here.

---

## Visual builder

Page Blocks has two editing modes for the same WordPress page:

- **Visual** edits the rendered page directly. Click to select, double-click to edit text, and use the floating formatting toolbar or Design inspector for text, links, images, theme colors, spacing, and responsive style overrides. Layers follow the native block tree.
- Add native Group, Columns, Heading, Paragraph, Image, and Button layouts. New sections use **Fixed / Auto** placement: blocks follow normal layout flow and dragging changes their order. Choose **Design → Layout → Placement → Freeform** for drag, resize, alignment guides, snapping, duplication, and keyboard nudges in desktop previews. Shift locks an axis, Ctrl/Cmd bypasses snapping, and Alt-drag duplicates. Switching back to Auto removes only the section's managed placement CSS, preserving content and other styling. At 768px and below, freeform sections stack in block reading order; content and style editing remain available.
- Drop files from your filesystem onto the Visual canvas to upload them to the WordPress Media Library. Images, video, audio, and other permitted files become native Image, Video, Audio, or File blocks. Auto placement inserts in document order; Freeform placement uses the drop position. WordPress checks file types, upload limits, and permissions. Upload errors remain visible, and an intervening section edit prevents stale insertion.
- **Code** opens the existing CodeMirror HTML/CSS/JS editors. Source-backed canvas edits change the selected code element while preserving the rest of the section. Linked, PHP-generated, formatted, and unsupported block output stays protected; use its existing Code or WordPress editing workflow.
- Selecting a native visual section activates Visual mode; selecting a code section activates Code mode. The Design inspector groups Layout, Typography, Appearance, and Fill into compact property rows, with color swatches and icon controls. Editor typography stays independent of the active theme.
- Block-theme previews use the selected page template’s native post-content layout and root padding. The toolbar and status bar stay in the workspace viewport while artwork and panels scroll.
- Switching modes happens in place without saving or navigating. **Save** uses the existing draft recovery, retry, and content-conflict checks. New visual sections save as native WordPress blocks in `post_content`; scoped layout CSS lives in an ordinary Page Block inside the Group. No separate saved visual tree is introduced.
- Open the workspace from the frontend admin bar or the **Open Page Blocks** button in the WordPress editor. New links select Visual mode. Existing builder links without a `pb_mode` keep opening Code mode.
- The workspace uses a small bundled set of Tabler SVGs from the local icon library. Canvas snapping and grid solving adapt GPL-compatible routines from [Gogh Editor](https://github.com/jamiemarsland/gogh-editor); see [attribution](docs/third-party/gogh-editor.md).
- **AI generation**, the reusable library, section tools, page settings, templates, import/export, and performance controls remain available in the workspace.
- Canvas tools are docked above the artwork; element controls stay within the viewport. The width indicator shows the actual artboard size. Preview failures pause direct canvas editing and offer Retry; Save shows persistent saved, unsaved, and error states.
- Native markup editing follows the existing administrator permission policy. Other roles retain code-section editing and can edit native blocks in the regular WordPress editor.

See the [visual and UX audit](docs/plans/2026-09-30-builder-ux-audit.md) for the local findings, fixes, verification, and remaining coverage limits.

### Everyday visual editing

Start with a Blank, Introduction, Three columns, Call to action, or Questions and answers section, or add your first block directly. The Add menu searches both blocks and starting sections. New Auto blocks go after the selected item; Freeform retains its desktop positioning tools.

The inspector opens Design controls first. Switch to Layers to navigate the native block tree, or use the parent breadcrumb to select a container. Color pickers and named theme swatches complement direct CSS-value entry. Code sections and their HTML/CSS/JS workflow remain available alongside visual sections.

Recovery drafts retain their original saved-page baseline and page settings. Conflicting or older hashless drafts remain available to inspect and export, with protection against overwriting newer work. Structural edits now participate in unsaved state, recovery, and undo.

See the [audit and prioritized plan](docs/plans/2026-10-01-everyday-builder-audit.md) for the completed work and follow-up milestones.

### Blank canvas and connected workflows

Choose **Page settings → Template → Blank canvas (no header or footer)** for a page containing only your content. It works with classic and block themes and keeps WordPress asset hooks active.

The **Library** picker is also available in the canvas Add menu. Preview a section, then insert an independent copy or a linked section. Selected-section controls offer **Convert to Code** and **Convert to Visual**. Native layouts retain WordPress block comments for exact restoration; simple HTML becomes editable native blocks, while unsupported markup remains code. PHP, dynamic bindings, shared open containers, and other ambiguous conversions are refused with the original intact. Converted block code requires 4.1.0 and uses the clipboard for reuse; the existing library continues to store ordinary code.

Use the Copy/Cut/Paste buttons or Command/Ctrl+C/X/V outside text inputs. Text and code editing keep normal clipboard behavior. Native copies have independent styling identities; failed clipboard access never removes a cut target. Auto movement reorders within its container; Cut/Paste moves content between containers and sections. Freeform keeps its existing positioning and snapping tools.

### Compatibility with the visual prototype

Sections saved by the unreleased `visualData` prototype keep rendering from their saved HTML/CSS. **Convert to WordPress blocks** is available in the canvas and ordinary WordPress editor. It replaces a supported prototype section with native Group, Columns, Heading, Paragraph, Image, and Button blocks. Existing CSS stays in a compact **Section styles** Page Block, including responsive rules. Conversion is undoable and takes effect on the saved page only after saving. Unsupported prototype data is left untouched.

No new visual layouts use the prototype schema or compiler. Existing hand-coded sections keep their current code workflow.

Enabled post types are configured under **Page Blocks → Settings**.

---

## Library

**Page Blocks → (main screen)** is a REST-driven card grid:

- **Live preview thumbnails** — lazy-loaded, scaled iframes rendering each block's HTML+CSS with your theme stylesheet.
- Search (debounced), status tabs (All / Published / Drafts / Trash) with counts.
- Per-card actions: **Edit**, **Duplicate**, **Copy shortcode**, **Trash** — plus **Restore** / **Delete forever** in Trash.
- Chips for HTML/CSS/JS/PHP, draft status, and 📍 assigned position.
- The classic `WP_List_Table` view remains available at `?view=list` (bulk operations).

Library blocks live in a dedicated table (`{prefix}gt_page_blocks`) with title, slug, status, code fields, output options, position, and priority.

---

## Theme building

Library blocks can be **placed into the theme** in two ways, both driven by the block's *Position* setting:

### 1. Theme regions (`region:*`)

Assign a block to a region — Header, Hero, Before content, After content, Sidebar, Footer, 404 — and render it from your theme:

```php
<?php gt_pb_region( 'header' ); ?>

<main>
	<?php /* the loop */ ?>
</main>

<?php gt_pb_region( 'footer', array( 'wrap' => false ) ); ?>
```

- `gt_pb_region( string $name, array $args = [] )` — renders all published blocks assigned to `region:$name`, ordered by priority. By default output is wrapped in `<div class="gt-pb-region gt-pb-region--{name}">`; pass `'wrap' => false` to disable.
- `gt_pb_has_region( string $name ): bool` — for conditional markup.
- A minimal hybrid theme can be little more than region calls — header, footer, hero, and 404 content all become editable Page Blocks.

### 2. Hook positions

Blocks can hook directly into core actions with no theme changes at all: `wp_head`, `wp_body_open`, `wp_footer`, `loop_start`, `loop_end`, `get_header`, `get_footer`, `get_sidebar`, plus **Before/After The Content** (applied via `the_content` on singular main-query content).

Extend the position list with the `gt_pb_positions` filter:

```php
add_filter( 'gt_pb_positions', function ( $positions ) {
	$positions['region:announcement'] = 'Theme region: Announcement bar';
	return $positions;
} );
```

---

## Shortcode

```
[page_block id="42"]
[page_block slug="cta-footer"]
```

Renders a published library block (HTML + scoped CSS/JS, honoring its output settings). Unpublished blocks render nothing.

---

## REST API (`pbb/v1`)

| Method | Route | Description |
|---|---|---|
| `GET` | `/wp-json/pbb/v1/blocks` | List blocks — `search`, `status`, `page`, `per_page` (≤100), `orderby`, `order`, `context` (`full` default; `summary` returns id/title/slug/status/position/php_exec/`has_content`/`has_css`/`has_js`/updated_at without code payloads) |
| `POST` | `/wp-json/pbb/v1/blocks` | Create a block (`title` required) |
| `GET` | `/wp-json/pbb/v1/blocks/<id>` | Get one block |
| `PUT/PATCH` | `/wp-json/pbb/v1/blocks/<id>` | Update fields (incl. `status` — restoring from trash) |
| `DELETE` | `/wp-json/pbb/v1/blocks/<id>` | Trash; `?force=true` deletes permanently |
| `POST` | `/wp-json/pbb/v1/blocks/<id>/duplicate` | Duplicate (slug + "(Copy)" title) |
| `GET` | `/wp-json/pbb/v1/blocks/<id>/render` | Server-rendered output (`html`, `css`, `js`) |

- List responses include `X-WP-Total`, `X-WP-TotalPages`, and status-count headers (`X-PBB-Published`, `X-PBB-Drafts`, `X-PBB-Trash`).
- Item fields: `id`, `title`, `slug`, `status`, `content`, `css`, `js`, `js_location`, `output`, `php_exec`, `format`, `position`, `priority`, `created_at`, `updated_at`.
- Permissions: read = `edit_posts`, write = `manage_options`. Authenticate with a standard `X-WP-Nonce` or application password.

---

## AI agents (Site Agent)

With [Site Agent](https://gauravtiwari.org/product/site-agent/) 0.4 or later active, the plugin registers its bundled skill (`agent-skills/page-blocks/SKILL.md`) through the `site_agent_skills` filter as `gt-page-blocks`, so any MCP client connected to Site Agent finds it with `list-skills` and `get-skill`. The skill runs `gt_pb_agent( $command, $input )` through Site Agent's PHP tool:

- `context`, `blocks.list|get|create|update|duplicate|render|trash` go through `pbb/v1` with its validation and permissions. New library blocks start as drafts with no position.
- `section.markup` serializes a `gt-page-block/page-block` block with `serialize_block()`.
- `page.sections`, `page.section`, `page.set_section` (change, insert after, append; nested sections included) and `page.create` (draft, optional blank canvas). Writes need `expected_sha256` from the latest read, refuse content that does not survive parse and re-serialize unchanged, refuse PHP sections, and stage published posts as the user's autosave unless `publish` is true.

Every command returns `ok` and never throws. Agents cannot enable PHP execution.

## Migrating from `marketers-delight/page-block` (≤ 2.4.0)

Version 2.6.0 renamed the block to **`gt-page-block/page-block`**. Nothing breaks on upgrade:

- The legacy name stays registered server-side, so existing content keeps rendering.
- In the editor, legacy blocks appear as *Page Block (legacy)* (hidden from the inserter) with a one-click **transform** to the new block.

To rewrite stored content permanently:

- **Admin:** Page Blocks → Settings → **Tools** → *Dry run* / *Migrate blocks* (shows the pending count).
- **WP-CLI:** `wp gt-pb migrate-blocks [--dry-run]`

The migration rewrites all serialized delimiter forms with exact-name boundaries, updates the database directly (post modified dates and `save_post` side effects are untouched), and cleans post caches. Both dropin blocks are covered: `marketers-delight/page-block` and `marketers-delight/inline-page-block`.

---

## Migrating off the Marketers Delight Page Blocks dropin

Moving a site from the theme dropin to this plugin takes two migrations, in this order.

**1. Import the library** — copies `{prefix}md_page_blocks` into `{prefix}gt_page_blocks`.

- **Admin:** Page Blocks → Settings → **Tools** → *Import from dropin*
- **WP-CLI:** `wp gt-pb migrate-library [--dry-run] [--overwrite]`

Row IDs are preserved. That is the whole point: `[page_block id="187"]` shortcodes and the `blockId` attribute on every placed block reference those numbers, so a re-keyed import would silently blank live sections. The import is idempotent — rows whose ID already exists are skipped unless you pass `--overwrite`.

Two things are rewritten on the way in:

- **PHP checksums** are recomputed from the imported content, so PHP-enabled blocks stay executable under the checksum gate below.
- **Positions** move from the dropin's `md_hook_*` theme hooks to plugin positions and theme regions (for example `md_hook_footer_top` → `region:footer`). An `md_hook_*` key with no equivalent is cleared to shortcode/block only and reported, because that hook never fires once the theme is gone — a block left pointing at it would be invisible with no explanation.

**2. Rewrite the block names** — `wp gt-pb migrate-blocks`, as above.

Then deactivate the dropin. Both plugins register `[page_block]`, so run them side by side only long enough to migrate.

### PHP execution

PHP in page blocks is off unless the site opts in, and then only for content whose save-time checksum still matches:

```php
// wp-config.php
define( 'GT_PB_ALLOW_PHP', true );        // MD_ALLOW_PHP_SNIPPETS is honoured too
define( 'GT_PB_ALLOW_INLINE_PHP', true ); // inline blocks only; off by default
```

Inline blocks live in `post_content` with no separately stored checksum, so a database-only edit to a post body cannot be detected — hence the second, separate constant. Library blocks need only the first. Both gates are overridable with the `gt_pb_can_execute_php` filter, which receives `( $default, $content, $checksum )`.

---

## Settings

**Page Blocks → Settings**

- **Post types**: where the visual builder is available.
- **AI**: OpenAI / Anthropic / Gemini API keys, default model, optional terminal tool.
- **Preview assets**: optional reset/typography/utilities stylesheets, custom preview CSS, `<head>` HTML, and footer JS for the builder preview.
- **Section CSS**: leave **Load CSS from a file** unchecked for inline CSS. Checked sections each get a stylesheet named `page-{pageId}-{abc12}.css`. The five-character ID changes on every page save, including title-only updates. Old files remain available for seven days for cached pages; unavailable storage falls back to inline CSS. JavaScript placement is independent.
- **Deferred section CSS**: enable **Defer CSS** beside the file option in the builder or Block Editor to download a section's stylesheet without blocking the first render. It uses `media="print"` and one small external loader that switches loaded styles to `all`, with a `<noscript>` stylesheet fallback. Off by default. Use it for below-the-fold sections; keep hero and shared layout CSS inline or non-deferred to avoid unstyled content and layout shifts. The loader works with CSP policies that allow same-origin scripts; nonce-based policies can authorize it through WordPress's `wp_script_attributes` filter. No inline event handler is required. Builder previews still apply all section CSS immediately.
- **Performance analysis**: open **Performance** in the full-page builder, or **Performance > Analyze section** in the Block Editor inspector. Inspect source/minified CSS and JavaScript sizes, expected CSS requests, duplicate CSS, image dimensions, lazy hero images, blocking HTML script tags, and repeated font preloads. Analysis includes unsaved code and resolves linked library sources without executing authored PHP or shortcodes. Sizes are before compression and do not predict a PageSpeed score.
- **Functionalities compatibility**: enabled fonts and their assignments, component CSS, header/body/footer snippets, frontend output, content filters, and opted-in editor helpers such as Prism are carried into the builder preview automatically. Module settings and filters remain authoritative. Unsaved preview content is processed through an authenticated frontend POST, with the same permission and nonce checks as the AJAX preview. Functionalities administrative tools, login/redirect rules, and save-time checks continue in their normal WordPress contexts.
- **Editing workflow**: clicking, focusing, or selecting preview text selects its section without refreshing the canvas. Saving keeps the selected section and preserves newer edits made while the save was in progress.
- **Tools**: block-name migration and dropin library import (see above).

---

## Hooks reference

| Hook | Type | Purpose |
|---|---|---|
| `gt_pb_positions` | filter | Add/remove position + region options |
| `gt_pb_can_execute_php` | filter | Gate PHP execution (`bool $can, string $content`) |
| `gt_page_blocks_builder_post_types` | filter | Builder-enabled post types |
| `gt_page_blocks_builder_preview_injection` | filter | Inject `headHtml` / `css` / `jsFooter` into the builder preview (`array $injection, int $post_id`) |
| `gt_page_blocks_builder_functionalities_compatibility` | filter | Enable the automatic Functionalities bridge (`bool $enabled, int $post_id`, default true when the plugin is active) |
| `gt_page_blocks_builder_preview_requires_server` | filter | Request frontend server rendering for preview integrations (`bool $required, int $post_id`) |
| `gt_page_blocks_builder_preview_html` | filter | Process rendered preview-section HTML without changing stored content (`string $html, int $post_id`) |
| `gt_page_blocks_builder_preview_style_urls` | filter | Match preview stylesheets to an isolated page template (`array $urls, int $post_id`) |
| `gt_pb_class_scan_content` | filter | Filter stylesheet content before class-suggestion scanning |
| `gt_pb_ai_request_timeout` | filter | AI request timeout (`int $seconds, string $provider`) |
| `gt_pb_ai_debug_enabled` / `gt_pb_ai_debug_log_raw_payload` / `gt_pb_ai_debug_max_length` | filter | AI debug logging controls |

### Helper functions

| Function | Purpose |
|---|---|
| `gt_page_blocks_builder_post_types()` | Post types the builder is offered on |
| `gt_page_blocks_builder_url( $post_id, $nonce )` | Front-end builder URL for a post |
| `gt_page_blocks_builder_nonce_action( $post_id )` | Nonce action for builder requests |
| `gt_page_blocks_preview_nonce_action( $post_id )` | Nonce action for preview requests |

### Renamed in 2.7.4

Both filters and all four helper functions were prefixed `md_` before 2.7.4,
after the theme this plugin grew out of. Every old name still works — the
filters run immediately before their replacements, and the functions delegate to
them — so existing snippets keep working. Each raises a pointer to its
replacement under `WP_DEBUG` while in use, and is otherwise silent. Update them
when convenient.

`gt_page_blocks_builder_nonce_action()` still returns its original
`md_page_blocks_builder_<id>` string: it identifies nonces already issued into
open tabs and saved URLs, so renaming the value would invalidate them for no
gain.

---

## Hooks

Four extension points. Actions cover the write and read paths; the filters let a
theme or plugin override a decision.

| Hook | Type | Fires | Signature |
|---|---|---|---|
| `gt_pb_block_saved` | action | A library block is created or updated | `( int $id, array $data, bool $is_new )` |
| `gt_pb_block_deleted` | action | A library block is permanently deleted | `( int $id )` |
| `gt_pb_block_rendered` | filter | A library block's HTML, before output | `( string $html, object $block )` |
| `gt_pb_block_conditions_match` | filter | A positioned block's display conditions are evaluated | `( bool $matches, object $block, array $rules )` |

Purging a page cache when a shared block changes is the common case:

```php
add_action( 'gt_pb_block_saved', function ( $id ) {
	if ( function_exists( 'rocket_clean_domain' ) ) {
		rocket_clean_domain();
	}
} );
```

Also available: `gt_pb_positions` (add theme regions), `gt_pb_can_execute_php`,
`gt_pb_ai_capability`, `gt_pb_ai_history_turns`, `gt_pb_ai_history_bytes`,
`gt_pb_revision_limit`, `gt_pb_usage_scan_limit`, `gt_pb_minify_js` and
`gt_pb_minify_css`.

## Security notes

- **PHP execution** is opt-in per block (*Execute PHP code*). At render time it is gated by the `gt_pb_can_execute_php` filter; when execution is not allowed, PHP tags are stripped rather than printed. Only grant block-editing access to users you'd trust with code execution, and consider tightening the filter for your environment.
- The block editor's live preview runs your block's JS inside an isolated iframe; PHP previews are rendered server-side through the same gate as the front end.
- REST writes require `manage_options`; AJAX endpoints are nonce-protected.

---

## Installation

1. Download `page-blocks-builder-vX.Y.Z.zip` from [Releases](https://github.com/wpgaurav/page-blocks-builder/releases) (or clone into `wp-content/plugins/page-blocks-builder`).
2. Activate **Page Blocks Builder**.
3. Visit **Page Blocks → Settings**: choose builder post types and (optionally) add an AI key.
4. Add a **Page Block** in the editor, or create reusable blocks under **Page Blocks**.

## Changelog

See [readme.txt](readme.txt) for the full changelog, and [Releases](https://github.com/wpgaurav/page-blocks-builder/releases) for tagged builds.

## Support This Project

Page Blocks Builder gives WordPress a CodePen-style editor for plain HTML, CSS and JS sections that you can place in posts, theme regions and hooks or render with a shortcode. It started as the Page Blocks dropin in Marketers Delight and I now maintain it as a free GPL plugin, with a migration path for sites still on the dropin.

If a Page Block let you drop hand-coded markup into a post and preview it with your theme's styles right in the editor, you can buy me a coffee.

<a href="https://buymeacoffee.com/gauravtiwari"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy me a coffee" height="50"></a>

Beyond a star, the most useful thing you can send is an issue with your WordPress and PHP versions and the steps that trigger the bug.

## Privacy

No telemetry: GT Page Blocks Builder doesn't send usage statistics, your content or your visitors' data to gauravtiwari.org.

when you activate a license, GT Page Blocks Builder sends the license key, the product ID, your site address and the plugin version to the FluentCart store at gauravtiwari.org. It contacts the store again when you deactivate the license and when WordPress checks for updates. Without a license, the update check sends only the product ID and the installed version, with no key and no site address, to learn whether a new version exists. Update packages download over HTTPS from the store or its Cloudflare R2 storage.

Every install also fetches `gauravtiwari.org/security/page-blocks-builder.json` twice a day to learn about security releases. The request carries no license key or content, but WordPress's default user-agent includes the site address and WordPress version. Define `GT_PB_DISABLE_SECURITY_CHANNEL` as `true` to turn it off.

The AI assistant calls OpenAI, Anthropic or Google Gemini only after an API key is added. The admin code editor loads Monaco from jsDelivr.

The store's [privacy policy](https://gauravtiwari.org/privacy-policy/) covers license data.

## License

GPL-2.0-or-later. Portions © Kolakube (Marketers Delight Page Blocks dropin, 2018–2026).

## Going back from 3.0.0

A file rollback restores 2.8.x behaviour. It does **not** revert the database:
the schema change to 1.2 is one-way, and the plugin's own update channel cannot
serve a downgrade.

1. Download `page-blocks-builder-v2.8.1.zip` from its GitHub release, which
   stays attached permanently for exactly this reason.
2. Replace the plugin directory with it.

What survives the rollback, and what to expect:

- **Your blocks are fine.** Every column 3.0.0 added is nullable or defaulted,
  so a 2.8.x write path that does not know about them still inserts.
- **PHP blocks keep working.** 3.0.0 rewrites their checksums to a keyed value;
  2.8.x computes an unkeyed md5 and will not match, so those blocks fall back
  to stripping PHP tags until an administrator re-saves them. Nothing is lost,
  but PHP output stops until you do.
- **The revisions table is left in place.** 2.8.x ignores it. Re-upgrading
  picks it back up.
- **Generated asset filenames revert to the unhashed name,** which 3.0.0 keeps
  writing as a copy precisely so this works.

If you are rolling back because something broke, please open an issue or email
the address in `SECURITY.md` before or after - a rollback that nobody hears
about is a bug that ships again.
