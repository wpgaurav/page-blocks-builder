<?php
/**
 * Block PHP runs from a temp file, and PHP names that file in every warning
 * the code raises. With random names a production debug log pointed at
 * "gt_pb_g26r8aoklk6a3MfuJWz on line 78" and nothing else; finding the block
 * took a database search. The label puts the block in the file name.
 */

use PHPUnit\Framework\TestCase;

final class PhpLabelTest extends TestCase {

	public function test_a_label_names_the_post_and_the_block(): void {
		$this->assertSame( 'post-1123161-deal-table', gt_pb_text::php_label( array( 'post', 1123161, 'Deal table' ) ) );
		$this->assertSame( 'library-12-pricing-grid', gt_pb_text::php_label( array( 'library', '12', 'pricing_grid' ) ) );
	}

	public function test_only_file_name_safe_characters_survive(): void {
		$label = gt_pb_text::php_label( array( 'post', 7, '../../etc/passwd <?php ?> "x"' ) );
		$this->assertMatchesRegularExpression( '/^[a-z0-9-]+$/', $label );
		$this->assertStringNotContainsString( '..', $label );
	}

	public function test_missing_parts_leave_no_stray_dashes(): void {
		$this->assertSame( 'post-42', gt_pb_text::php_label( array( 'post', 42, '' ) ) );
		$this->assertSame( '', gt_pb_text::php_label( array( '', '' ) ) );
	}

	public function test_long_names_are_capped(): void {
		$label = gt_pb_text::php_label( array( 'post', 1, str_repeat( 'very long block name ', 10 ) ) );
		$this->assertLessThanOrEqual( 48, strlen( $label ) );
		$this->assertStringEndsNotWith( '-', $label );
	}
}
