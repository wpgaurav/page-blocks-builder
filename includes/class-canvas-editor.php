<?php
/** Preview-only native block markers and canvas assets. Saved blocks stay native. */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

final class GT_PB_Canvas_Editor {
	private const EDITABLE_NATIVE = array(
		'core/group', 'core/columns', 'core/column', 'core/heading', 'core/paragraph',
		'core/buttons', 'core/button', 'core/image', 'core/video', 'core/audio', 'core/file',
	);

	/** Check the editor-only visibility metadata of a supported native block. */
	public static function is_hidden_native_section( array $block ): bool {
		return true === ( $block['attrs']['metadata']['gtPbbHidden'] ?? false ) &&
			in_array( $block['blockName'] ?? '', self::EDITABLE_NATIVE, true );
	}

	/** Skip rendering the hidden native subtree, including its dynamic children. */
	public static function hide_native_section( $rendered, array $block ) {
		return self::is_hidden_native_section( $block ) ? '' : $rendered;
	}

	/** Build a transient post from the standalone builder's sections. */
	public static function builder_document( array $sections ): string {
		$parts = array();
		foreach ( $sections as $section ) {
			if ( ! empty( $section['collapsed'] ) || ! empty( $section['sectionHidden'] ) ) {
				continue;
			}
			$uid = $section['uid'];
			if ( 'foreign' === $section['kind'] ) {
				$raw = $section['serialized'];
				if ( '' === trim( $raw ) ) {
					continue;
				}
				$blocks  = self::mark_canvas_blocks( parse_blocks( $raw ), $uid );
				$parts[] = '<!--gt-pb:start:' . $uid . ':foreign-->' . serialize_blocks( $blocks ) . '<!--gt-pb:end:' . $uid . '-->';
				continue;
			}
			$linked = ! empty( $section['blockId'] ) || ( ! empty( $section['blockSlug'] ) && '' === trim( $section['content'] ) );
			unset( $section['uid'], $section['kind'], $section['collapsed'], $section['serialized'] );
			$parts[] = '<!--gt-pb:start:' . $uid . ':' . ( $linked ? 'linked' : 'block' ) . '-->' .
				get_comment_delimited_block_content( GT_Page_Blocks_Builder::BLOCK_NAME, $section, '' ) .
				'<!--gt-pb:end:' . $uid . '-->';
		}
		return implode( "\n\n", $parts );
	}

	private static function mark_canvas_blocks( array $blocks, string $uid, array $parent = array() ): array {
		$position = 0;
		foreach ( $blocks as &$block ) {
			if ( null === $block['blockName'] && '' === trim( $block['innerHTML'] ) ) {
				continue;
			}
			$path = array_merge( $parent, array( $position++ ) );
			if ( in_array( $block['blockName'], self::EDITABLE_NATIVE, true ) ) {
				$block['attrs']['_pbCanvasPath']    = implode( '.', $path );
				$block['attrs']['_pbCanvasSection'] = $uid;
			}
			$block['innerBlocks'] = self::mark_canvas_blocks( $block['innerBlocks'], $uid, $path );
		}
		return $blocks;
	}

	/** Annotate the existing rendered wrapper. In particular, add no HTML around open code sections. */
	public static function builder_native_marker( string $html, array $block ): string {
		$uid  = $block['attrs']['_pbCanvasSection'] ?? '';
		$path = $block['attrs']['_pbCanvasPath'] ?? '';
		if ( ! is_string( $uid ) || ! preg_match( '/^pb-[a-z0-9]+$/D', $uid ) || ! is_string( $path ) ||
			! preg_match( '/^\d+(?:\.\d+)*$/D', $path ) || ! in_array( $block['blockName'], self::EDITABLE_NATIVE, true ) ) {
			return $html;
		}
		$attrs = ' data-pb-canvas-section="' . $uid . '" data-pb-canvas-path="' . $path . '" data-pb-canvas-type="' . $block['blockName'] . '"';
		return preg_replace( '/<(?!style\b|script\b)([a-z][a-z0-9:-]*)(?=[\s>])/i', '<$1' . $attrs, $html, 1 ) ?? $html;
	}

	/** Attach editor IDs to the transient block tree, never to saved content. */
	public static function mark_document_sections( string $content, array $ids, array $native_ids = array() ): string {
		$blocks = parse_blocks( $content );
		$index  = 0;
		$native_index = 0;
		$walk   = static function ( array &$blocks ) use ( &$walk, &$index, &$native_index, $ids, $native_ids ) {
			foreach ( $blocks as &$block ) {
				if ( GT_Page_Blocks_Builder::is_page_block_name( (string) $block['blockName'] ) ) {
					$id = $ids[ $index++ ] ?? '';
					if ( is_string( $id ) && preg_match( '/^pb-[a-f0-9]{32}$/D', $id ) ) {
						$block['attrs']['_pbbPreviewId'] = $id;
					}
				}
				if ( in_array( $block['blockName'], GT_PB_Editor_Design::BLOCKS, true ) ) {
					$id = $native_ids[ $native_index++ ] ?? '';
					if ( is_string( $id ) && preg_match( '/^pb-[a-f0-9]{32}$/D', $id ) ) {
						$block['attrs']['_pbbNativePreviewId'] = $id;
					}
				}
				$walk( $block['innerBlocks'] );
			}
		};
		$walk( $blocks );
		return $index === count( $ids ) && ( ! $native_ids || $native_index === count( $native_ids ) ) ? serialize_blocks( $blocks ) : $content;
	}

	/** Ownership comments preserve the HTML even when a wrapper spans sections. */
	public static function document_section_markers( string $html, array $block ): string {
		$native = $block['attrs']['_pbbNativePreviewId'] ?? '';
		if ( $native && is_string( $native ) && preg_match( '/^pb-[a-f0-9]{32}$/D', $native ) &&
			in_array( $block['blockName'], GT_PB_Editor_Design::BLOCKS, true ) ) {
			if ( class_exists( 'WP_HTML_Tag_Processor' ) ) {
				$processor = new WP_HTML_Tag_Processor( $html );
				if ( $processor->next_tag() ) {
					$processor->set_attribute( 'data-pbb-native', $native );
					return $processor->get_updated_html();
				}
			} else {
				// Older WordPress versions can annotate the known native wrapper without rewriting its inner HTML.
				return preg_replace( '/^\s*<(?:div|section|article|header|footer|nav|aside|figure|h[1-6]|p|ul|ol|li)(?=[\s>])/i', '$0 data-pbb-native="' . $native . '"', $html, 1 ) ?? $html;
			}
		}
		$id = $block['attrs']['_pbbPreviewId'] ?? '';
		if ( ! GT_Page_Blocks_Builder::is_page_block_name( (string) $block['blockName'] ) ||
			! is_string( $id ) || ! preg_match( '/^pb-[a-f0-9]{32}$/D', $id ) ) {
			return $html;
		}
		return '<!--gt-pb:start:' . $id . ':block-->' . $html . '<!--gt-pb:end:' . $id . '-->';
	}

	/** Recover the post-content layout omitted by the standalone editing shell. */
	public static function template_layout( $post_id, $slug ) {
		if ( 'page-blocks-full-builder.php' === $slug ) {
			return array(
				'css'       => 'body{margin:0;padding:0;}.pb-preview-content{box-sizing:border-box;display:flow-root;width:100%;max-width:none;margin:0;padding:0;}',
				'className' => 'pb-preview-content',
			);
		}
		if ( ! wp_is_block_theme() || ! function_exists( 'wp_get_layout_style' ) || ! function_exists( 'wp_style_engine_get_styles' ) ) {
			return array();
		}
		$post = get_post( $post_id );
		if ( ! $post ) {
			return array();
		}
		$slugs = 'default-template' === $slug || 'default' === $slug ? array( 'page-' . $post->post_name, 'page', 'singular', 'index' ) : array( $slug );
		if ( 'page' !== $post->post_type && count( $slugs ) > 1 ) {
			$slugs = array( 'single-' . $post->post_type, 'single', 'singular', 'index' );
		}
		$find = static function ( $blocks ) use ( &$find ) {
			foreach ( $blocks as $block ) {
				if ( 'core/post-content' === $block['blockName'] ) {
					return $block['attrs'];
				}
				if ( 'core/query' !== $block['blockName'] ) {
					$found = $find( $block['innerBlocks'] );
					if ( null !== $found ) {
						return $found;
					}
				}
			}
			return null;
		};
		foreach ( $slugs as $candidate ) {
			$template = get_block_template( get_stylesheet() . '//' . $candidate, 'wp_template' );
			if ( ! $template ) {
				continue;
			}
			$attrs = $find( parse_blocks( $template->content ) );
			if ( null === $attrs ) {
				return array();
			}
			$layout  = $attrs['layout'] ?? array( 'type' => 'constrained' );
			$css     = wp_get_layout_style( '.pb-preview-content', $layout );
			$padding = wp_get_global_styles( array( 'spacing', 'padding' ) );
			$spacing = wp_style_engine_get_styles(
				array(
					'spacing' => array(
						'padding' => array(
							'left'  => is_array( $padding ) ? ( $padding['left'] ?? '0' ) : '0',
							'right' => is_array( $padding ) ? ( $padding['right'] ?? '0' ) : '0',
						),
					),
				)
			);
			$css    .= '.pb-preview-content{box-sizing:border-box;display:flow-root;' . ( $spacing['css'] ?? '' ) . '}';
			return array(
				'css'       => $css,
				'className' => 'wp-block-post-content pb-preview-content',
			);
		}
		return array();
	}

	public static function icons() {
		$icons = array();
		foreach ( array( 'layout', 'code', 'external-link', 'eye', 'layout-sidebar', 'settings', 'x', 'plus', 'typography', 'text-caption', 'photo', 'click', 'arrows-move', 'arrow-back-up', 'arrow-forward-up', 'copy', 'trash', 'grid-dots', 'chevron-up', 'chevron-down', 'bold', 'italic', 'link', 'letter-a', 'paint', 'text-size', 'box-padding', 'box-margin', 'arrows-horizontal', 'border-radius', 'align-left', 'align-center', 'align-right', 'device-desktop', 'device-tablet', 'device-mobile', 'info-circle', 'cut', 'clipboard', 'arrows-exchange', 'books' ) as $name ) {
			// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Trusted bundled local SVG, never a remote URL.
			$icons[ $name ] = str_replace( '<svg', '<svg aria-hidden="true" focusable="false"', (string) file_get_contents( GT_PB_BUILDER_DIR . 'assets/icons/tabler/' . $name . '.svg' ) );
		}
		return $icons;
	}

	public static function enqueue() {
		wp_enqueue_media();
		wp_enqueue_style( 'gt-pb-canvas-editor', GT_PB_BUILDER_URL . 'assets/css/canvas-editor.css', array( 'gt-page-block-builder-shell' ), filemtime( GT_PB_BUILDER_DIR . 'assets/css/canvas-editor.css' ) );
		wp_enqueue_script( 'gt-pb-canvas-layout', GT_PB_BUILDER_URL . 'assets/js/canvas-layout.js', array(), filemtime( GT_PB_BUILDER_DIR . 'assets/js/canvas-layout.js' ), true );
		wp_enqueue_script( 'gt-pb-prototype-conversion', GT_PB_BUILDER_URL . 'assets/js/prototype-conversion.js', array( 'wp-blocks' ), filemtime( GT_PB_BUILDER_DIR . 'assets/js/prototype-conversion.js' ), true );
		wp_enqueue_script( 'gt-pb-canvas-bridge', GT_PB_BUILDER_URL . 'assets/js/canvas-bridge.js', array(), filemtime( GT_PB_BUILDER_DIR . 'assets/js/canvas-bridge.js' ), true );
		wp_enqueue_script( 'gt-pb-canvas-presets', GT_PB_BUILDER_URL . 'assets/js/canvas-presets.js', array( 'wp-blocks' ), filemtime( GT_PB_BUILDER_DIR . 'assets/js/canvas-presets.js' ), true );
		foreach ( array( 'canvas-conversion', 'canvas-clipboard' ) as $module ) {
			wp_enqueue_script( 'gt-pb-' . $module, GT_PB_BUILDER_URL . 'assets/js/' . $module . '.js', array( 'wp-blocks' ), filemtime( GT_PB_BUILDER_DIR . 'assets/js/' . $module . '.js' ), true );
		}
		wp_enqueue_style( 'gt-pb-canvas-library', GT_PB_BUILDER_URL . 'assets/css/canvas-library.css', array(), filemtime( GT_PB_BUILDER_DIR . 'assets/css/canvas-library.css' ) );
		wp_enqueue_script( 'gt-pb-canvas-editor', GT_PB_BUILDER_URL . 'assets/js/canvas-editor.js', array( 'wp-blocks', 'wp-block-library', 'gt-page-block-preview-dom', 'gt-pb-canvas-layout', 'gt-pb-canvas-bridge', 'gt-pb-prototype-conversion', 'gt-pb-canvas-presets', 'gt-pb-canvas-conversion', 'gt-pb-canvas-clipboard' ), filemtime( GT_PB_BUILDER_DIR . 'assets/js/canvas-editor.js' ), true );
	}

	/** Mark supported blocks while rendering a draft; never modify the saved markup. */
	public static function preview( $raw, $uid ) {
		if ( ! is_string( $uid ) || ! preg_match( '/^pb-[a-z0-9]+$/', $uid ) ) {
			return do_blocks( $raw );
		}
		$filter = array( __CLASS__, 'builder_native_marker' );
		add_filter( 'render_block', $filter, 100, 2 );
		try {
			return implode( '', array_map( 'render_block', self::mark_canvas_blocks( parse_blocks( $raw ), $uid ) ) );
		} finally {
			remove_filter( 'render_block', $filter, 100 );
		}
	}
}
