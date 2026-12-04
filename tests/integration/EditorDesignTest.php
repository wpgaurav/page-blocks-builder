<?php
use PHPUnit\Framework\TestCase;

final class EditorDesignTest extends TestCase {
	public function test_compiles_state_and_breakpoint_rules_and_discards_unsupported_values(): void {
		$rules = array(
			'desktop' => array( 'base' => array( 'font-size' => '36px', 'color' => 'red;display:none' ) ),
			'mobile'  => array( 'focus' => array( 'font-size' => '20px', 'background-color' => 'url(test)' ) ),
		);
		$this->assertSame(
			'.audit{font-size:36px;}@media(max-width:767px){.audit:focus-visible{font-size:20px!important;}}',
			GT_PB_Editor_Design::compile( '.audit', $rules )
		);
	}

	public function test_reusable_class_edits_keep_the_slug_and_refuse_a_stale_revision(): void {
		$create = new WP_REST_Request( 'POST', '/pbb/v1/design-classes' );
		$create->set_body_params( array( 'title' => 'Acceptance class', 'rules' => array( 'desktop' => array( 'base' => array( 'color' => '#466425' ) ) ) ) );
		$first  = rest_do_request( $create )->get_data();
		$this->assertArrayHasKey( 'id', $first );
		try {
			$update = new WP_REST_Request( 'POST', '/pbb/v1/design-classes' );
			$update->set_body_params( array( 'id' => $first['id'], 'title' => 'Updated acceptance class', 'rules' => $first['rules'], 'hash' => $first['hash'] ) );
			$saved = rest_do_request( $update )->get_data();
			$this->assertSame( $first['slug'], $saved['slug'] );
			$this->assertNotSame( $first['hash'], $saved['hash'] );
			$this->assertSame( 409, rest_do_request( $update )->get_status() );
			$this->assertNotEmpty( wp_get_post_revisions( $first['id'] ) );
		} finally {
			wp_delete_post( $first['id'], true );
		}
	}
}
