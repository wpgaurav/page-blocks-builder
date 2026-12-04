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
			$slug = preg_replace( '/[^a-z0-9-]+/', '', remove_accents( strtolower( $title ) ) );
			$fields['post_name'] = ( substr( trim( $slug, '-' ), 0, 80 ) ?: 'style' ) . '-' . substr( wp_generate_uuid4(), 0, 8 );
		}
		$result = wp_insert_post( wp_slash( $fields ), true );
		return is_wp_error( $result ) ? $result : self::class_record( get_post( $result ) );
	}

	public static function clean_rules( $input ): array {
		$output = array();
		foreach ( self::BREAKPOINTS as $device => $width ) {
			foreach ( self::STATES as $state => $suffix ) {
				foreach ( self::PROPERTIES as $property ) {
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
				$rules .= $selector . self::STATES[ $state ] . '{' . $properties . '}';
			}
			$width = self::BREAKPOINTS[ $device ];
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
			if ( preg_match( '/^pbb-class-([a-z0-9-]+)$/D', $name, $matched ) ) {
				$record = get_page_by_path( $matched[1], OBJECT, self::POST_TYPE );
				self::$css[ $name ] = $record && 'publish' === $record->post_status
					? self::compile( '.' . $name, self::class_record( $record )['rules'] )
					: '';
			}
			if ( preg_match( '/^pbb-design-[a-f0-9]{32}$/D', $name ) && ! empty( $attrs[ self::ATTRIBUTE ] ) && is_array( $attrs[ self::ATTRIBUTE ] ) ) {
				self::$css[ $name ] = self::compile( '.' . $name . '.' . $name, $attrs[ self::ATTRIBUTE ], true );
			}
		}
	}

	public static function collect_rendered( string $html, array $block ): string {
		if ( ! is_admin() ) {
			self::collect( $block );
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
