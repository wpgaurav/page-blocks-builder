<?php
/**
 * How render_block() resolves a library reference.
 *
 * 3.0.0 made blockSlug win over blockId so a linked block survives being copied
 * to another site. That precedence is correct and must not change. What it
 * exposed is a client-side gap: the builder writes blockSlug when you link, and
 * the block editor never clears it when you detach — so a detached block keeps
 * rendering the library row over the user's own copy.
 *
 * These pin the server contract the editor has to satisfy.
 */

use PHPUnit\Framework\TestCase;

final class LinkedBlockResolutionTest extends TestCase {

	private static int $row_id = 0;
	private static string $slug = 'gtpb-linkres-fixture';

	public static function setUpBeforeClass(): void {
		$db = new gt_pb_db();
		$existing = $db->get_by_slug( self::$slug );
		if ( $existing ) {
			$db->delete( (int) $existing->id );
		}
		self::$row_id = (int) $db->insert( array(
			'title'   => 'Link resolution fixture',
			'slug'    => self::$slug,
			'content' => '<section id="from-library">LIBRARY-VERSION</section>',
			'status'  => 'publish',
		) );
	}

	public static function tearDownAfterClass(): void {
		if ( self::$row_id ) {
			( new gt_pb_db() )->delete( self::$row_id );
		}
	}

	private function render( array $attrs ): string {
		return (string) $GLOBALS['gt_page_blocks_builder']->render_block( $attrs );
	}

	public function test_slug_only_resolves_to_the_library_row(): void {
		$out = $this->render( array( 'blockSlug' => self::$slug ) );
		$this->assertStringContainsString( 'LIBRARY-VERSION', $out );
	}

	public function test_id_only_resolves_to_the_library_row(): void {
		$out = $this->render( array( 'blockId' => self::$row_id ) );
		$this->assertStringContainsString( 'LIBRARY-VERSION', $out );
	}

	public function test_id_and_slug_agreeing_resolve_once(): void {
		$out = $this->render( array( 'blockId' => self::$row_id, 'blockSlug' => self::$slug ) );
		$this->assertSame( 1, substr_count( $out, 'LIBRARY-VERSION' ) );
	}

	/**
	 * The live bug.
	 *
	 * blockId 0 means the user detached this block and owns the code now. A
	 * blockSlug left behind by the link makes render_block() serve the library
	 * row instead, so their edits never reach a visitor and nothing reports it.
	 */
	public function test_detached_block_with_a_stale_slug_renders_its_own_content(): void {
		$out = $this->render( array(
			'blockId'   => 0,
			'blockSlug' => self::$slug,
			'content'   => '<section id="mine">MY-DETACHED-COPY</section>',
		) );

		$this->assertStringContainsString( 'MY-DETACHED-COPY', $out,
			'a detached block must render its own content, not the library row it was copied from' );
		$this->assertStringNotContainsString( 'LIBRARY-VERSION', $out );
	}

	public function test_a_slug_that_no_longer_exists_falls_back_to_the_id(): void {
		$out = $this->render( array( 'blockId' => self::$row_id, 'blockSlug' => 'gtpb-deleted-slug' ) );
		$this->assertStringContainsString( 'LIBRARY-VERSION', $out,
			'a renamed or deleted slug must fall back to the id rather than rendering nothing' );
	}

	public function test_repeated_lookups_stay_current_after_library_writes(): void {
		global $wpdb;

		$db = new gt_pb_db();
		$slug = 'pbb-reference-cache-' . wp_generate_uuid4();
		$attrs = array( 'blockSlug' => $slug );
		$queries = $wpdb->num_queries;
		$this->assertSame( '', $this->render( $attrs ) );
		$this->assertSame( '', $this->render( $attrs ) );
		$this->assertSame( 1, $wpdb->num_queries - $queries );

		$id = (int) $db->insert( array(
			'title'   => 'Reference cache fixture',
			'slug'    => $slug,
			'status'  => 'publish',
			'content' => '<p>Original</p>',
		) );
		$this->assertGreaterThan( 0, $id );
		try {
			$queries = $wpdb->num_queries;
			$this->assertSame( '<p>Original</p>', $this->render( $attrs ) );
			$this->assertSame( '<p>Original</p>', $this->render( $attrs ) );
			$this->assertSame( 1, $wpdb->num_queries - $queries );

			$this->assertTrue( $db->update( $id, array( 'content' => '<p>Updated</p>' ) ) );
			$this->assertSame( '<p>Updated</p>', $this->render( $attrs ) );
			$this->assertTrue( $db->delete( $id ) );
			$this->assertSame( '', $this->render( $attrs ) );
		} finally {
			if ( $db->get( $id ) ) {
				$db->delete( $id );
			}
		}
	}

	public function test_head_uses_the_same_reference_as_the_rendered_block(): void {
		$db = new gt_pb_db();
		$id = (int) $db->insert( array(
			'title'      => 'Portable CSS fixture',
			'slug'       => 'pbb-portable-css-' . wp_generate_uuid4(),
			'content'    => '<p>Portable content</p>',
			'css'        => '.pbb-portable-css{display:grid}',
			'status'     => 'publish',
			'conditions' => array( 'post_ids' => array( PHP_INT_MAX ) ),
		) );
		$this->assertGreaterThan( 0, $id );
		$attrs = array( 'blockSlug' => $db->get( $id )->slug, 'blockId' => self::$row_id );
		$placement = serialize_block( array(
			'blockName'    => GT_Page_Blocks_Builder::LEGACY_BLOCK_NAME,
			'attrs'        => $attrs,
			'innerContent' => array(),
		) );
		$conditional = serialize_block( array(
			'blockName'    => GT_Page_Blocks_Builder::BLOCK_NAME,
			'attrs'        => array( 'respectConditions' => true ) + $attrs,
			'innerContent' => array(),
		) );
		$post_id = wp_insert_post( array(
			'post_type'    => 'page',
			'post_title'   => 'Portable CSS placement fixture',
			'post_status'  => 'publish',
			'post_content' => wp_slash( $conditional . $placement . $placement ),
		) );

		$plugin = clone $GLOBALS['gt_page_blocks_builder'];
		$discovery = new ReflectionProperty( GT_Page_Blocks_Builder::class, 'document_page_blocks' );
		$discovery->setValue( $plugin, null );
		$previous_query = $GLOBALS['wp_query'];
		$previous_head = $GLOBALS['wp_filter']['wp_head'] ?? null;
		$GLOBALS['wp_query'] = new WP_Query( array( 'page_id' => $post_id ) );
		unset( $GLOBALS['wp_filter']['wp_head'] );

		try {
			$plugin->collect_css_for_head();
			ob_start();
			try {
				do_action( 'wp_head' );
				$head = ob_get_contents();
			} finally {
				ob_end_clean();
			}
			$this->assertSame( 1, substr_count( $head, '.pbb-portable-css{display:grid}' ) );
			$this->assertSame( '', $plugin->render_block( array( 'respectConditions' => true ) + $attrs ) );
			$this->assertSame( '<p>Portable content</p>', $plugin->render_block( $attrs ) );
		} finally {
			$GLOBALS['wp_query'] = $previous_query;
			if ( $previous_head ) {
				$GLOBALS['wp_filter']['wp_head'] = $previous_head;
			} else {
				unset( $GLOBALS['wp_filter']['wp_head'] );
			}
			wp_delete_post( $post_id, true );
			$db->delete( $id );
		}
	}
}
