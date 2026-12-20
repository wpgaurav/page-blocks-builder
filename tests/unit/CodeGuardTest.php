<?php
/**
 * Users without unfiltered_html cannot add or change a Page Block's code, but
 * their edits must not wipe code an administrator already stored.
 */

use PHPUnit\Framework\TestCase;

if ( ! defined( 'ABSPATH' ) ) {
	define( 'ABSPATH', __DIR__ . '/' );
}
require_once __DIR__ . '/../../includes/class-code-guard.php';

final class CodeGuardTest extends TestCase {

	private static function block( array $attrs, array $inner = array(), string $name = 'gt-page-block/page-block' ): array {
		return array( 'blockName' => $name, 'attrs' => $attrs, 'innerBlocks' => $inner, 'innerHTML' => '', 'innerContent' => array() );
	}

	public function test_new_code_from_an_author_is_removed(): void {
		$saved = GT_PB_Code_Guard::guard(
			array( self::block( array( 'content' => '<p>x</p>', 'js' => 'fetch(1)', 'css' => 'p{}', 'phpExec' => true, 'jsLocation' => 'inline', 'output' => 'file', 'cssOutput' => 'file' ) ) ),
			array()
		);
		$this->assertSame( array( 'content' => '<p>x</p>' ), $saved[0]['attrs'] );
	}

	public function test_unchanged_admin_code_survives_edits_and_moves(): void {
		$previous = array(
			self::block( array( 'content' => 'a', 'js' => 'admin()' ) ),
			self::block( array( 'content' => 'b', 'css' => '.b{}' ) ),
		);
		// Reordered, content edited, code untouched.
		$this->assertNull(
			GT_PB_Code_Guard::guard(
				array(
					self::block( array( 'content' => 'B2', 'css' => '.b{}' ) ),
					self::block( array( 'content' => 'A2', 'js' => 'admin()' ) ),
				),
				$previous
			)
		);
	}

	public function test_changed_code_reverts_to_the_stored_code_at_that_position(): void {
		$saved = GT_PB_Code_Guard::guard(
			array( self::block( array( 'content' => 'a', 'js' => 'evil()', 'jsLocation' => 'inline' ) ) ),
			array( self::block( array( 'content' => 'a', 'js' => 'admin()' ) ) )
		);
		$this->assertSame( array( 'content' => 'a', 'js' => 'admin()' ), $saved[0]['attrs'] );
	}

	public function test_nested_and_legacy_blocks_are_covered(): void {
		$saved = GT_PB_Code_Guard::guard(
			array(
				self::block(
					array(),
					array( self::block( array( 'css' => 'x{}' ), array(), 'marketers-delight/page-block' ) ),
					'core/group'
				),
			),
			array()
		);
		$this->assertSame( array(), $saved[0]['innerBlocks'][0]['attrs'] );
	}

	public function test_defaults_and_other_blocks_are_untouched(): void {
		$this->assertNull(
			GT_PB_Code_Guard::guard(
				array(
					self::block( array( 'content' => 'a', 'js' => '', 'jsLocation' => 'footer', 'output' => 'inline', 'phpExec' => false ) ),
					self::block( array( 'js' => 'not a page block' ), array(), 'core/html' ),
				),
				array()
			)
		);
	}

	public function test_page_blocks_inside_converted_content_are_covered(): void {
		// Stand-ins for parse_blocks() and serialize_blocks().
		$parse     = static fn( string $content ): array => json_decode( substr( $content, strlen( 'wp:gt-page-block/page-block|' ) ), true );
		$serialize = static fn( array $blocks ): string => 'wp:gt-page-block/page-block|' . json_encode( $blocks );
		$section   = static fn( array $inner ): array => self::block( array( 'nativeContent' => true, 'content' => $serialize( $inner ) ) );

		$previous = array( $section( array( self::block( array( 'js' => 'admin()' ) ) ) ) );
		$this->assertNull( GT_PB_Code_Guard::guard( $previous, $previous, $parse, $serialize ) );

		$saved = GT_PB_Code_Guard::guard(
			array( $section( array( self::block( array( 'js' => 'evil()' ) ), self::block( array( 'css' => 'x{}' ) ) ) ) ),
			$previous,
			$parse,
			$serialize
		);
		$inner = $parse( $saved[0]['attrs']['content'] );
		$this->assertSame( array( 'js' => 'admin()' ), $inner[0]['attrs'] );
		$this->assertSame( array(), $inner[1]['attrs'] );
	}
}
