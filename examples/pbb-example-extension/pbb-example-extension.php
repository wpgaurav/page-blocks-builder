<?php
/**
 * Plugin Name: Page Blocks Builder Example Extension
 * Description: Shows the Page Blocks Builder hooks API: a breakpoint, an inspector control, an element action, a label filter and an inspector panel.
 * Version: 1.0.0
 * Requires Plugins: page-blocks-builder
 * License: GPL-2.0-or-later
 *
 * @package PBB_Example_Extension
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action(
	'gt_pb_loaded',
	static function () {
		// A small-phone breakpoint for the design controls.
		add_filter(
			'gt_pb_breakpoints',
			static function ( array $breakpoints ): array {
				$breakpoints['small'] = 480;
				return $breakpoints;
			}
		);

		// Keep section output readable while debugging.
		add_filter(
			'gt_pb_minify',
			static function ( bool $minify ): bool {
				return $minify && ! ( defined( 'WP_DEBUG' ) && WP_DEBUG );
			}
		);

		// Mark each rendered section so it is easy to find in the page source.
		// gt_pb_section_output runs after minifying, so the comment survives.
		add_filter(
			'gt_pb_section_output',
			static function ( string $output, array $attributes ): string {
				$name = isset( $attributes['name'] ) ? (string) $attributes['name'] : '';
				return '' === $name || '' === $output ? $output : '<!-- section: ' . esc_html( str_replace( '--', '', $name ) ) . ' -->' . $output;
			},
			10,
			2
		);

		add_action(
			'gt_pb_editor_enqueue',
			static function () {
				wp_enqueue_script(
					'pbb-example-extension',
					plugins_url( 'editor.js', __FILE__ ),
					array( 'gt-pb-api', 'wp-element', 'wp-components', 'wp-i18n', 'wp-plugins' ),
					'1.0.0',
					true
				);
			}
		);
	}
);
