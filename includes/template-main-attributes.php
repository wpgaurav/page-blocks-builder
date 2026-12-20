<?php
/**
 * Attributes for the <main> element the Page Blocks templates print.
 *
 * A page can add classes and data, aria and tabindex attributes to the
 * template's <main> through the `_gt_pb_main_attrs` post meta (an array of
 * name => value) or the `gt_pb_main_attributes` filter. Its sections then sit
 * directly in that <main>, with no wrapper element of their own.
 *
 * @package GT_Page_Blocks_Builder
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! function_exists( 'gt_pb_main_attributes' ) ) {
	/**
	 * Build the attribute string for the template's <main>.
	 *
	 * @param array $defaults Attributes the template always prints.
	 * @return string
	 */
	function gt_pb_main_attributes( array $defaults ): string {
		$post_id = (int) get_queried_object_id();
		$extra   = $post_id ? get_post_meta( $post_id, '_gt_pb_main_attrs', true ) : array();
		$extra   = (array) apply_filters( 'gt_pb_main_attributes', is_array( $extra ) ? $extra : array(), $post_id );
		$attrs   = $defaults;

		foreach ( $extra as $name => $value ) {
			$name = strtolower( (string) $name );
			if ( ! preg_match( '/^(class|tabindex|data-[a-z0-9-]+|aria-[a-z-]+)$/', $name ) ) {
				continue;
			}
			if ( 'class' === $name ) {
				$classes        = array_filter( array_map( 'sanitize_html_class', preg_split( '/\s+/', (string) $value ) ) );
				$attrs['class'] = trim( ( $attrs['class'] ?? '' ) . ' ' . implode( ' ', $classes ) );
				continue;
			}
			$attrs[ $name ] = (string) $value;
		}

		$html = '';
		foreach ( $attrs as $name => $value ) {
			$html .= ' ' . $name . '="' . esc_attr( (string) $value ) . '"';
		}

		return ltrim( $html );
	}
}
