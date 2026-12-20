<?php
/** Responsive block styles and reusable class definitions. */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

final class GT_PB_Editor_Design {
	const POST_TYPE = 'gt_pbb_class';
	const ATTRIBUTE = 'pbbDesign';
	const BREAKPOINTS = array( 'desktop' => 0, 'tablet' => 1024, 'mobile' => 767 );
	const STATES = array( 'base' => '', 'hover' => ':hover', 'focus' => ':focus-visible' );
	const BLOCKS = array(
		'core/group', 'core/columns', 'core/column', 'core/heading', 'core/paragraph',
		'core/list', 'core/list-item', 'core/image', 'core/buttons', 'core/button', 'core/cover', 'core/media-text',
	);
	const PROPERTIES = array(
		'display', 'flex-direction', 'flex-wrap', 'justify-content', 'align-items',
		'gap', 'grid-template-columns', 'grid-column', 'grid-row', 'width', 'max-width',
		'min-height', 'padding', 'margin', 'font-size', 'font-weight', 'line-height',
		'text-align', 'color', 'background-color', 'border', 'border-radius', 'box-shadow',
	);

	private static $css = array();
	private static $emitted = array();

	public static function init(): void {
		add_filter( 'register_block_type_args', array( __CLASS__, 'attributes' ), 10, 2 );
		add_action( 'init', array( __CLASS__, 'register_class_type' ) );
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
		add_filter( 'render_block', array( __CLASS__, 'collect_rendered' ), 10, 2 );
		add_action( 'wp_head', array( __CLASS__, 'output_head' ), 100 );
		add_action( 'wp_footer', array( __CLASS__, 'print_css' ), 100 );
	}

	public static function attributes( array $args, string $name ): array {
		if ( in_array( $name, self::BLOCKS, true ) ) {
			$args['attributes'][ self::ATTRIBUTE ] = array( 'type' => 'object' );
		}
		return $args;
	}

	public static function register_class_type(): void {
		register_post_type(
			self::POST_TYPE,
			array(
				'labels'       => array( 'name' => __( 'Page Blocks classes', 'page-blocks-builder' ) ),
				'public'       => false,
				'can_export'   => true,
				'supports'     => array( 'title', 'editor', 'revisions' ),
			)
		);
	}

	public static function register_routes(): void {
		register_rest_route(
			'pbb/v1',
			'/design-classes',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( __CLASS__, 'list_classes' ),
					'permission_callback' => static fn() => current_user_can( 'edit_posts' ),
					'args'                => array(
						'search' => array( 'type' => 'string', 'default' => '' ),
						'slug'   => array( 'type' => 'string', 'default' => '' ),
					),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( __CLASS__, 'save_class' ),
					'permission_callback' => static fn() => current_user_can( 'manage_options' ),
				),
			)
		);
	}

	public static function list_classes( WP_REST_Request $request ): array {
		if ( '' !== $request['slug'] ) {
			$record = get_page_by_path( $request['slug'], OBJECT, self::POST_TYPE );
			return $record && 'publish' === $record->post_status ? array( self::class_record( $record ) ) : array();
		}
		$classes = get_posts(
			array(
				'post_type'      => self::POST_TYPE,
				'post_status'    => 'publish',
				'posts_per_page' => -1,
				'orderby'        => 'title',
				'order'          => 'ASC',
				's'              => sanitize_text_field( $request['search'] ),
			)
		);
		return array_map( array( __CLASS__, 'class_record' ), $classes );
	}

	private static function class_record( WP_Post $post ): array {
		return array(
			'id'    => $post->ID,
			'slug'  => $post->post_name,
			'title' => $post->post_title,
			'rules' => self::clean_rules( json_decode( $post->post_content, true ) ),
			'hash'  => hash( 'sha256', $post->post_title . "\n" . $post->post_content ),
		);
	}

	public static function save_class( WP_REST_Request $request ) {
		$title = is_string( $request['title'] ) ? sanitize_text_field( $request['title'] ) : '';
		$id    = absint( $request['id'] );
		if ( '' === $title || strlen( $title ) > 120 || ! is_array( $request['rules'] ) ) {
			return new WP_Error( 'pbb_class_invalid', __( 'Provide a class name and valid style rules.', 'page-blocks-builder' ), array( 'status' => 400 ) );
		}
		$rules = self::clean_rules( $request['rules'] );
		if ( $id ) {
			$post = get_post( $id );
			if ( ! $post || self::POST_TYPE !== $post->post_type || 'publish' !== $post->post_status ) {
				return new WP_Error( 'pbb_class_missing', __( 'This class is unavailable.', 'page-blocks-builder' ), array( 'status' => 404 ) );
			}
			if ( self::class_record( $post )['hash'] !== $request['hash'] ) {
				return new WP_Error( 'pbb_class_conflict', __( 'This class changed in another editor. Reload it before saving.', 'page-blocks-builder' ), array( 'status' => 409 ) );
			}
		}
		$fields = array(
			'ID'           => $id,
			'post_type'    => self::POST_TYPE,
			'post_status'  => 'publish',
			'post_title'   => $title,
			'post_content' => wp_json_encode( $rules ),
		);
		if ( ! $id ) {
			$slug = preg_replace( '/[^a-z0-9-]+/', '', sanitize_title( $title ) );
			$fields['post_name'] = ( substr( trim( $slug, '-' ), 0, 80 ) ?: 'style' ) . '-' . substr( wp_generate_uuid4(), 0, 8 );
		}
		$result = wp_insert_post( wp_slash( $fields ), true );
		return is_wp_error( $result ) ? $result : self::class_record( get_post( $result ) );
	}

	/**
	 * Breakpoints keyed by name, as max-width in pixels. desktop is always
	 * present with 0 (no media query).
	 *
	 * @since 4.4.0
	 * @return array<string,int>
	 */
	public static function breakpoints(): array {
		/**
		 * Filters the design breakpoints: name => max-width in pixels.
		 * desktop (0) is always kept. Names may use a-z, 0-9 and dashes.
		 *
		 * @since 4.4.0
		 *
		 * @param array<string,int> $breakpoints Breakpoints.
		 */
		$filtered = (array) apply_filters( 'gt_pb_breakpoints', self::BREAKPOINTS );
		$output   = array( 'desktop' => 0 );
		foreach ( $filtered as $name => $width ) {
			if ( is_string( $name ) && preg_match( '/^[a-z0-9-]{1,32}$/D', $name ) && 'desktop' !== $name && (int) $width > 0 ) {
				$output[ $name ] = (int) $width;
			}
		}
		// Widest first, so narrower media queries print later and win.
		uasort( $output, static fn( $a, $b ) => ( 0 === $a ? -1 : ( 0 === $b ? 1 : $b <=> $a ) ) );
		return $output;
	}

	/**
	 * Interaction states keyed by name, as a selector suffix.
	 *
	 * @since 4.4.0
	 * @return array<string,string>
	 */
	public static function states(): array {
		/**
		 * Filters the design states: name => selector suffix such as
		 * ':hover' or '::before'. base ('') is always kept.
		 *
		 * @since 4.4.0
		 *
		 * @param array<string,string> $states States.
		 */
		$filtered = (array) apply_filters( 'gt_pb_states', self::STATES );
		$output   = array( 'base' => '' );
		foreach ( $filtered as $name => $suffix ) {
			if ( is_string( $name ) && preg_match( '/^[a-z0-9-]{1,32}$/D', $name ) && 'base' !== $name &&
				is_string( $suffix ) && preg_match( '/^(?::{1,2}[a-z-]+(?:\([a-z0-9 .#:_-]*\))?)+$/D', $suffix ) ) {
				$output[ $name ] = $suffix;
			}
		}
		return $output;
	}

	/**
	 * CSS properties the design controls may write.
	 *
	 * @since 4.4.0
	 * @return string[]
	 */
	public static function properties(): array {
		/**
		 * Filters the CSS properties the design controls may write. Values
		 * still pass the same validation.
		 *
		 * @since 4.4.0
		 *
		 * @param string[] $properties CSS property names.
		 */
		return self::property_names( apply_filters( 'gt_pb_style_properties', self::PROPERTIES ) );
	}

	/**
	 * Valid CSS property names from a filtered value of any type.
	 *
	 * @param mixed $value Filter result.
	 * @return string[]
	 */
	private static function property_names( mixed $value ): array {
		$names = array();
		foreach ( is_array( $value ) ? $value : array() as $name ) {
			if ( is_string( $name ) && preg_match( '/^-{0,2}[a-z][a-z0-9-]{0,63}$/D', $name ) ) {
				$names[ $name ] = $name;
			}
		}
		return array_values( $names );
	}

	public static function clean_rules( $input ): array {
		$output = array();
		$states = self::states();
		$properties = self::properties();
		foreach ( self::breakpoints() as $device => $width ) {
			foreach ( $states as $state => $suffix ) {
				foreach ( $properties as $property ) {
					$value = $input[ $device ][ $state ][ $property ] ?? '';
					if ( ! is_string( $value ) || '' === trim( $value ) || strlen( $value ) > 180 ||
						preg_match( '/[;{}<>@\\\\]|\/\*|url\s*\(|!important/i', $value ) ||
						'' === safecss_filter_attr( $property . ':' . $value ) ) {
						continue;
					}
					$output[ $device ][ $state ][ $property ] = trim( $value );
				}
			}
		}
		return $output;
	}

	public static function compile( string $selector, array $input, bool $instance = false ): string {
		$css = '';
		foreach ( self::clean_rules( $input ) as $device => $states ) {
			$rules = '';
			foreach ( $states as $state => $decls ) {
				$properties = '';
				foreach ( $decls as $property => $value ) {
					$properties .= $property . ':' . $value . ( $instance || 'desktop' !== $device ? '!important' : '' ) . ';';
				}
				$rules .= $selector . ( self::states()[ $state ] ?? '' ) . '{' . $properties . '}';
			}
			$width = self::breakpoints()[ $device ] ?? 0;
			$css  .= $width ? '@media(max-width:' . $width . 'px){' . $rules . '}' : $rules;
		}
		return $css;
	}

	private static function collect( array $block ): void {
		$attrs = $block['attrs'] ?? array();
		$classes = $attrs['className'] ?? '';
		$names = is_string( $classes ) ? preg_split( '/\s+/', $classes ) : array();
		foreach ( $names as $name ) {
			if ( isset( self::$css[ $name ] ) ) {
				continue;
			}
			if ( preg_match( '/^pbb-class-([a-z0-9-]+)$/D', $name ) ) {
				self::collect_class( $name );
			}
			if ( preg_match( '/^pbb-design-[a-f0-9]{32}$/D', $name ) && ! empty( $attrs[ self::ATTRIBUTE ] ) && is_array( $attrs[ self::ATTRIBUTE ] ) ) {
				self::$css[ $name ] = self::compile( '.' . $name . '.' . $name, $attrs[ self::ATTRIBUTE ], true );
			}
		}
		// Shared classes used inside a Page Block's own HTML.
		if ( isset( $block['blockName'] ) && is_string( $block['blockName'] ) && class_exists( 'GT_Page_Blocks_Builder' ) &&
			GT_Page_Blocks_Builder::is_page_block_name( $block['blockName'] ) && isset( $attrs['content'] ) && is_string( $attrs['content'] ) ) {
			self::collect_html( $attrs['content'] );
		}
	}

	/**
	 * Compile one shared class (pbb-class-{slug}) once per request.
	 *
	 * @since 4.4.0
	 */
	private static function collect_class( string $name ): void {
		if ( isset( self::$css[ $name ] ) || ! preg_match( '/^pbb-class-([a-z0-9-]+)$/D', $name, $matched ) ) {
			return;
		}
		$record = get_page_by_path( $matched[1], OBJECT, self::POST_TYPE );
		self::$css[ $name ] = $record && 'publish' === $record->post_status
			? self::compile( '.' . $name, self::class_record( $record )['rules'] )
			: '';
	}

	/**
	 * Shared class names used in class attributes of an HTML fragment.
	 *
	 * @since 4.4.0
	 * @return string[]
	 */
	public static function shared_classes_in( string $html ): array {
		if ( ! str_contains( $html, 'pbb-class-' ) || ! preg_match_all( '/\bclass\s*=\s*("[^"]*"|\'[^\']*\'|[^\s>]+)/i', $html, $attributes ) ) {
			return array();
		}
		$names = array();
		foreach ( $attributes[1] as $value ) {
			if ( preg_match_all( '/(?<![\w-])pbb-class-[a-z0-9-]+(?![\w-])/', $value, $found ) ) {
				foreach ( $found[0] as $name ) {
					$names[ $name ] = true;
				}
			}
		}
		return array_keys( $names );
	}

	private static function collect_html( string $html ): void {
		foreach ( self::shared_classes_in( $html ) as $name ) {
			self::collect_class( $name );
		}
	}

	public static function collect_rendered( string $html, array $block ): string {
		if ( ! is_admin() ) {
			self::collect( $block );
			// Linked library sections and template regions only show their
			// HTML once rendered.
			if ( isset( $block['blockName'] ) && is_string( $block['blockName'] ) && class_exists( 'GT_Page_Blocks_Builder' ) && GT_Page_Blocks_Builder::is_page_block_name( $block['blockName'] ) ) {
				self::collect_html( $html );
			}
		}
		return $html;
	}

	private static function walk( array $blocks ): void {
		foreach ( $blocks as $block ) {
			self::collect( $block );
			self::walk( $block['innerBlocks'] );
		}
	}

	public static function output_head(): void {
		$post = is_singular() ? get_queried_object() : null;
		if ( $post instanceof WP_Post && str_contains( $post->post_content, 'pbb-' ) ) {
			self::walk( parse_blocks( $post->post_content ) );
		}
		self::print_css();
	}

	public static function print_css(): void {
		$pending = array_diff_key( self::$css, self::$emitted );
		if ( ! $pending ) {
			return;
		}
		ksort( $pending );
		self::$emitted += $pending;
		$css = implode( '', $pending );
		if ( '' !== $css ) {
			// Selectors are validated by collect() and values by clean_rules().
			echo '<style data-pbb-design>' . $css . '</style>' . "\n"; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
		}
	}
}
