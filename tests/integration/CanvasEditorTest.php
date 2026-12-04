<?php
use PHPUnit\Framework\TestCase;

final class CanvasEditorTest extends TestCase {
	public function test_block_template_content_width_is_respected_without_rendering_post_content(): void {
		$post_id = wp_insert_post( array( 'post_type' => 'page', 'post_title' => 'Preview layout test', 'post_content' => 'Content should not execute' ) );
		$template_id = wp_insert_post( array( 'post_type' => 'wp_template', 'post_name' => 'pbb-width-qa', 'post_title' => 'Width QA', 'post_status' => 'publish', 'post_content' => '<!-- wp:post-content {"layout":{"type":"constrained","contentSize":"72rem"}} /-->' ) );
		wp_set_object_terms( $template_id, get_stylesheet(), 'wp_theme' );
		try {
			$layout = GT_PB_Canvas_Editor::template_layout( $post_id, 'pbb-width-qa' );
			if ( ! wp_is_block_theme() ) {
				$this->assertSame( array(), $layout );
				return;
			}
			$this->assertStringContainsString( 'max-width:72rem', $layout['css'] );
			$this->assertSame( 'wp-block-post-content pb-preview-content', $layout['className'] );
			$this->assertSame( 'Content should not execute', get_post_field( 'post_content', $post_id ) );
		} finally {
			wp_delete_post( $template_id, true );
			wp_delete_post( $post_id, true );
		}
	}

	public function test_prototype_uses_its_stored_fallback_without_a_custom_compiler(): void {
		$input = array(
			'content' => '<section id="kept">Saved prototype</section>',
			'css' => '#kept{color:red}',
			'visualData' => array( 'version' => 1, 'root' => array( 'type' => 'section' ) ),
		);
		$method = new ReflectionMethod( GT_Page_Blocks_Builder::class, 'normalize_builder_section' );
		$result = $method->invoke( $GLOBALS['gt_page_blocks_builder'], $input );
		$this->assertSame( $input['content'], $result['content'] );
		$this->assertSame( $input['css'], $result['css'] );
		$this->assertSame( $input['visualData'], $result['visualData'] );
		$this->assertStringContainsString( 'Saved prototype', $GLOBALS['gt_page_blocks_builder']->render_block( $result ) );
	}

	public function test_builder_entry_url_selects_the_canvas_workspace(): void {
		$url = gt_page_blocks_builder_url( 39, 'test-nonce' );
		parse_str( (string) wp_parse_url( $url, PHP_URL_QUERY ), $query );
		$this->assertSame( 'visual', $query['pb_mode'] );
		$this->assertSame( '39', $query['post_id'] );
		$this->assertSame( 'test-nonce', $query['pb_nonce'] );
	}

	public function test_legacy_code_entry_does_not_replace_default_template(): void {
		if ( wp_is_block_theme() ) {
			$this->markTestSkipped( 'The legacy template change only affected classic themes.' );
		}
		$post_id = wp_insert_post( array( 'post_type' => 'page', 'post_title' => 'Default template in Code mode' ) );
		$query   = $_GET;
		try {
			$_GET = array(
				'build'    => 'page-blocks',
				'post_id'  => (string) $post_id,
				'pb_nonce' => wp_create_nonce( gt_page_blocks_builder_nonce_action( $post_id ) ),
			);
			$template = $GLOBALS['gt_page_blocks_builder']->builder_template_include( 'original.php' );
			$this->assertSame( GT_PB_BUILDER_DIR . 'templates/builder-shell.php', $template );
			$this->assertSame( '', get_page_template_slug( $post_id ) );
			$this->assertFalse( metadata_exists( 'post', $post_id, '_wp_page_template' ) );
		} finally {
			$_GET = $query;
			wp_delete_post( $post_id, true );
		}
	}

	public function test_native_preview_paths_are_temporary_and_ignore_whitespace(): void {
		$raw = "\n<!-- wp:group {\"layout\":{\"type\":\"default\"}} --><div class=\"wp-block-group\"><!-- wp:heading --><h2 class=\"wp-block-heading\">Native heading</h2><!-- /wp:heading --></div><!-- /wp:group -->\n";
		$preview = GT_PB_Canvas_Editor::preview( $raw, 'pb-preview1' );
		$this->assertStringContainsString( 'data-pb-canvas-path="0"', $preview );
		$this->assertStringContainsString( 'data-pb-canvas-path="0.0"', $preview );
		$this->assertStringContainsString( 'data-pb-canvas-type="core/heading"', $preview );
		$this->assertStringNotContainsString( 'data-pb-canvas', do_blocks( $raw ) );
		$this->assertStringNotContainsString( '_pbCanvasPath', $raw );
	}

	public function test_document_markers_keep_cross_section_ancestors_and_leave_the_source_alone(): void {
		$make = static fn( string $markup ) => get_comment_delimited_block_content( 'gt-page-block/page-block', array( 'content' => $markup ), '' );
		$source = $make( '<section><h2>First</h2>' ) . $make( '<p>Second</p></section>' );
		$ids = array( 'pb-' . str_repeat( 'a', 32 ), 'pb-' . str_repeat( 'b', 32 ) );
		$marked = GT_PB_Canvas_Editor::mark_document_sections( $source, $ids );
		$this->assertSame( $source, GT_PB_Canvas_Editor::mark_document_sections( $source, array( $ids[0] ) ) );
		$blocks = parse_blocks( $marked );
		$this->assertSame( $ids[0], $blocks[0]['attrs']['_pbbPreviewId'] );
		$this->assertSame( $ids[1], $blocks[1]['attrs']['_pbbPreviewId'] );
		add_filter( 'render_block', array( 'GT_PB_Canvas_Editor', 'document_section_markers' ), 100, 2 );
		try {
			$preview = do_blocks( $marked );
			$this->assertMatchesRegularExpression( '~<section><h2>First</h2>.*<p>Second</p></section>~s', $preview );
			$this->assertStringContainsString( '<!--gt-pb:start:' . $ids[1], $preview );
		} finally {
			remove_filter( 'render_block', array( 'GT_PB_Canvas_Editor', 'document_section_markers' ), 100 );
		}
		$this->assertStringNotContainsString( 'gt-pb:start:', do_blocks( $source ) );
	}

	public function test_standalone_document_keeps_section_and_native_paths_in_the_theme_render(): void {
		$markup = GT_PB_Canvas_Editor::builder_document( array(
			array( 'kind' => 'block', 'uid' => 'pb-open', 'content' => '<section class="shared"><h2>First</h2>' ),
			array( 'kind' => 'block', 'uid' => 'pb-close', 'content' => '<p>Second</p></section>' ),
			array( 'kind' => 'block', 'uid' => 'pb-hidden', 'content' => '<p>Hidden</p>', 'collapsed' => true ),
			array( 'kind' => 'foreign', 'uid' => 'pb-native', 'serialized' => '<!-- wp:heading --><h2 class="wp-block-heading">Native heading</h2><!-- /wp:heading -->' ),
		) );
		add_filter( 'render_block', array( 'GT_PB_Canvas_Editor', 'builder_native_marker' ), 100, 2 );
		try {
			$html = do_blocks( $markup );
			$this->assertMatchesRegularExpression( '~<section class="shared"><h2>First</h2>.*<p>Second</p></section>~s', $html );
			$this->assertStringContainsString( '<!--gt-pb:start:pb-close:block-->', $html );
			$this->assertStringContainsString( 'data-pb-canvas-section="pb-native" data-pb-canvas-path="0"', $html );
			$this->assertStringNotContainsString( 'Hidden', $html );
		} finally {
			remove_filter( 'render_block', array( 'GT_PB_Canvas_Editor', 'builder_native_marker' ), 100 );
		}
	}
}
