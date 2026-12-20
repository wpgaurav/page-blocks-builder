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

	const NAME = '/^[a-z0-9-]{1,32}$/D';
	const PROPERTY = '/^-{0,2}[a-z][a-z0-9-]{0,63}$/D';

	private static $css = array();
	private static $emitted = array();
	/** @var array<string,string> Shared class names (pbb-class-{slug}) waiting to compile, name => slug. */
	private static $wanted = array();
	/** @var array<string,array{0:string,1:array}> Filtered registries, keyed by hook: [ callback signature, value ]. */
	private static $memo = array();

	public static function init(): void {
		add_filter( 'register_block_type_args', array( __CLASS__, 'attributes' ), 10, 2 );
		add_action( 'init', array( __CLASS__, 'register_class_type' ) );
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
		add_filter( 'render_block', array( __CLASS__, 'collect_rendered' ), 10, 2 );
		// Library sections rendered by the [page_block] shortcode and theme
		// regions never pass through render_block.
		add_filter( 'gt_pb_block_rendered', array( __CLASS__, 'collect_library_output' ), 99, 1 );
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
			// Non-Latin titles come back from sanitize_title() percent-encoded,
			// which would leave a run of hex. Use a neutral word instead.
			$slug = sanitize_title( $title );
			if ( '' === $slug || str_contains( $slug, '%' ) ) {
				$slug = 'style';
			}
			$slug = (string) preg_replace( '/[^a-z0-9-]+/', '', $slug );
			$fields['post_name'] = ( substr( trim( $slug, '-' ), 0, 80 ) ?: 'style' ) . '-' . substr( wp_generate_uuid4(), 0, 8 );
		}
		$result = wp_insert_post( wp_slash( $fields ), true );
		return is_wp_error( $result ) ? $result : self::class_record( get_post( $result ) );
	}

	/**
	 * A filtered registry, computed once per set of attached callbacks.
	 *
	 * breakpoints(), states() and properties() run inside compile loops, so
	 * each is cached until a callback is added to or removed from its hook.
	 *
	 * @param string   $hook  Filter name.
	 * @param callable $build Builds the value.
	 * @return array
	 */
	private static function memo( string $hook, callable $build ): array {
		global $wp_filter;
		$signature = '';
		if ( isset( $wp_filter[ $hook ] ) && $wp_filter[ $hook ] instanceof WP_Hook ) {
			foreach ( $wp_filter[ $hook ]->callbacks as $priority => $callbacks ) {
				$signature .= $priority . ':' . implode( ',', array_keys( $callbacks ) ) . '|';
			}
		}
		if ( ! isset( self::$memo[ $hook ] ) || self::$memo[ $hook ][0] !== $signature ) {
			self::$memo[ $hook ] = array( $signature, (array) $build() );
		}
		return self::$memo[ $hook ][1];
	}

	/**
	 * Breakpoints keyed by name, as max-width in pixels. desktop is always
	 * present with 0 (no media query).
	 *
	 * @since 4.4.0
	 * @return array<string,int>
	 */
	public static function breakpoints(): array {
		return self::memo(
			'gt_pb_breakpoints',
			static function (): array {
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
					if ( is_string( $name ) && preg_match( self::NAME, $name ) && 'desktop' !== $name && (int) $width > 0 ) {
						$output[ $name ] = (int) $width;
					}
				}
				// Widest first, so narrower media queries print later and win.
				uasort( $output, static fn( $a, $b ) => ( 0 === $a ? -1 : ( 0 === $b ? 1 : $b <=> $a ) ) );
				return $output;
			}
		);
	}

	/**
	 * Interaction states keyed by name, as a selector suffix.
	 *
	 * @since 4.4.0
	 * @return array<string,string>
	 */
	public static function states(): array {
		return self::memo(
			'gt_pb_states',
			static function (): array {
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
					if ( is_string( $name ) && preg_match( self::NAME, $name ) && 'base' !== $name &&
						is_string( $suffix ) && preg_match( '/^(?::{1,2}[a-z-]+(?:\([a-z0-9 .#:_-]*\))?)+$/D', $suffix ) ) {
						$output[ $name ] = $suffix;
					}
				}
				return $output;
			}
		);
	}

	/**
	 * CSS properties the design controls may write.
	 *
	 * @since 4.4.0
	 * @return string[]
	 */
	public static function properties(): array {
		return self::memo(
			'gt_pb_style_properties',
			static function (): array {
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
		);
	}

	/**
	 * The properties editors may offer: properties() less any that
	 * safecss_filter_attr() refuses outright, so the editor never shows a
	 * value the server would drop.
	 *
	 * @since 4.4.0
	 * @return string[]
	 */
	public static function editor_properties(): array {
		return array_values( array_filter( self::properties(), static fn( string $property ): bool => '' !== safecss_filter_attr( $property . ':0' ) ) );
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
			if ( is_string( $name ) && preg_match( self::PROPERTY, $name ) ) {
				$names[ $name ] = $name;
			}
		}
		return array_values( $names );
	}

	/**
	 * Whether a declaration value is safe to store and print. Mirrored in
	 * visual-shared.js (validValue), which must stay in step.
	 *
	 * @param string $property CSS property.
	 * @param mixed  $value    Value.
	 */
	private static function valid_value( string $property, $value ): bool {
		return is_string( $value ) && '' !== trim( $value ) && strlen( $value ) <= 180 &&
			! preg_match( '/[;{}<>@\\\\]|\/\*|url\s*\(|!important/i', $value ) &&
			'' !== safecss_filter_attr( $property . ':' . $value );
	}

	/**
	 * Keys of $input in a stable order: the registered ones first, in their
	 * registered order, then any others as given.
	 *
	 * @param array    $input Keyed values.
	 * @param string[] $known Registered keys.
	 * @return string[]
	 */
	private static function ordered_keys( array $input, array $known ): array {
		$keys = array();
		foreach ( $known as $key ) {
			if ( array_key_exists( $key, $input ) ) {
				$keys[] = $key;
			}
		}
		foreach ( array_keys( $input ) as $key ) {
			if ( is_string( $key ) && ! in_array( $key, $keys, true ) ) {
				$keys[] = $key;
			}
		}
		return $keys;
	}

	/**
	 * Valid rules for storage.
	 *
	 * Breakpoint, state and property names only need a valid form, not a
	 * current registration: rules written for a breakpoint, state or property
	 * an extension added survive while that extension is off, and print
	 * again when it comes back. compile() prints registered ones only. Values
	 * always pass valid_value().
	 *
	 * @param mixed $input { breakpoint: { state: { property: value } } }.
	 * @return array<string,array<string,array<string,string>>>
	 */
	public static function clean_rules( $input ): array {
		$output = array();
		if ( ! is_array( $input ) ) {
			return $output;
		}
		foreach ( self::ordered_keys( $input, array_keys( self::breakpoints() ) ) as $device ) {
			if ( ! preg_match( self::NAME, $device ) || ! is_array( $input[ $device ] ) ) {
				continue;
			}
			foreach ( self::ordered_keys( $input[ $device ], array_keys( self::states() ) ) as $state ) {
				if ( ! preg_match( self::NAME, $state ) || ! is_array( $input[ $device ][ $state ] ) ) {
					continue;
				}
				foreach ( self::ordered_keys( $input[ $device ][ $state ], self::properties() ) as $property ) {
					$value = $input[ $device ][ $state ][ $property ];
					if ( preg_match( self::PROPERTY, $property ) && self::valid_value( $property, $value ) ) {
						$output[ $device ][ $state ][ $property ] = trim( $value );
					}
				}
			}
		}
		return $output;
	}

	/**
	 * Clean rules limited to the registered breakpoints, states and
	 * properties, in their registered order.
	 *
	 * @param array $rules Clean rules.
	 * @return array<string,array<string,array<string,string>>>
	 */
	private static function registered_rules( array $rules ): array {
		$output     = array();
		$states     = self::states();
		$properties = self::properties();
		foreach ( self::breakpoints() as $device => $width ) {
			foreach ( $states as $state => $suffix ) {
				foreach ( $properties as $property ) {
					if ( isset( $rules[ $device ][ $state ][ $property ] ) && is_string( $rules[ $device ][ $state ][ $property ] ) ) {
						$output[ $device ][ $state ][ $property ] = $rules[ $device ][ $state ][ $property ];
					}
				}
			}
		}
		return $output;
	}

	/**
	 * CSS for one set of rules.
	 *
	 * @param string $selector Validated selector.
	 * @param array  $input    Rules.
	 * @param bool   $instance Per-block styles: every declaration !important.
	 * @param bool   $clean    Validate the rules first. Pass false only for
	 *                         rules that already came through clean_rules().
	 */
	public static function compile( string $selector, array $input, bool $instance = false, bool $clean = true ): string {
		$css         = '';
		$breakpoints = self::breakpoints();
		$states      = self::states();
		foreach ( self::registered_rules( $clean ? self::clean_rules( $input ) : $input ) as $device => $by_state ) {
			$rules = '';
			foreach ( $by_state as $state => $decls ) {
				$properties = '';
				foreach ( $decls as $property => $value ) {
					$properties .= $property . ':' . $value . ( $instance || 'desktop' !== $device ? '!important' : '' ) . ';';
				}
				$rules .= $selector . ( $states[ $state ] ?? '' ) . '{' . $properties . '}';
			}
			$width = $breakpoints[ $device ] ?? 0;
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
			self::want_class( $name );
			if ( preg_match( '/^pbb-design-[a-f0-9]{32}$/D', $name ) && ! empty( $attrs[ self::ATTRIBUTE ] ) && is_array( $attrs[ self::ATTRIBUTE ] ) ) {
				self::$css[ $name ] = self::compile( '.' . $name . '.' . $name, $attrs[ self::ATTRIBUTE ], true );
			}
		}
		// Shared classes used inside a Page Block's own HTML.
		if ( isset( $block['blockName'] ) && is_string( $block['blockName'] ) && class_exists( 'GT_Page_Blocks_Builder' ) &&
			GT_Page_Blocks_Builder::is_page_block_name( $block['blockName'] ) ) {
			if ( isset( $attrs['content'] ) && is_string( $attrs['content'] ) ) {
				self::collect_html( $attrs['content'] );
			}
			// A linked library section keeps its HTML in the library row.
			$plugin = $GLOBALS['gt_page_blocks_builder'] ?? null;
			$row    = $plugin instanceof GT_Page_Blocks_Builder ? $plugin->resolve_library_reference( $attrs ) : null;
			if ( $row && isset( $row->content ) ) {
				self::collect_html( (string) $row->content );
			}
		}
	}

	/**
	 * Queue one shared class (pbb-class-{slug}). Queued classes compile
	 * together, with one query, when the CSS prints.
	 *
	 * @since 4.4.0
	 */
	private static function want_class( string $name ): void {
		if ( ! isset( self::$css[ $name ] ) && preg_match( '/^pbb-class-([a-z0-9-]+)$/D', $name, $matched ) ) {
			self::$wanted[ $name ] = $matched[1];
		}
	}

	/** Compile every queued shared class. */
	private static function resolve_wanted(): void {
		$wanted       = array_diff_key( self::$wanted, self::$css );
		self::$wanted = array();
		if ( ! $wanted ) {
			return;
		}
		$records = array();
		foreach ( array_chunk( array_values( array_unique( $wanted ) ), 100 ) as $slugs ) {
			$posts = get_posts(
				array(
					'post_type'              => self::POST_TYPE,
					'post_status'            => 'publish',
					'post_name__in'          => $slugs,
					'posts_per_page'         => count( $slugs ),
					'no_found_rows'          => true,
					'update_post_meta_cache' => false,
					'update_post_term_cache' => false,
				)
			);
			foreach ( $posts as $post ) {
				$records[ $post->post_name ] = $post;
			}
		}
		foreach ( $wanted as $name => $slug ) {
			$record = $records[ $slug ] ?? null;
			// Stored rules are already clean; compile only narrows them to
			// what is registered now.
			self::$css[ $name ] = $record instanceof WP_Post
				? self::compile( '.' . $name, self::clean_rules( json_decode( $record->post_content, true ) ), false, false )
				: '';
		}
	}

	/**
	 * Shared class names used in class attributes of an HTML fragment.
	 *
	 * @since 4.4.0
	 * @return string[]
	 */
	public static function shared_classes_in( string $html ): array {
		// (?<![\w-]) so data-class="pbb-class-x" and similar don't count.
		if ( ! str_contains( $html, 'pbb-class-' ) || ! preg_match_all( '/(?<![\w-])class\s*=\s*("[^"]*"|\'[^\']*\'|[^\s>]+)/i', $html, $attributes ) ) {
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
			self::want_class( $name );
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

	/**
	 * Shared classes in a library section's output (gt_pb_block_rendered),
	 * for the [page_block] shortcode and theme regions. Printed in <head>
	 * when found in time, otherwise in the footer.
	 *
	 * @param mixed $html Rendered library section.
	 * @return mixed
	 */
	public static function collect_library_output( $html ) {
		if ( is_string( $html ) && ! is_admin() ) {
			self::collect_html( $html );
		}
		return $html;
	}

	private static function walk( array $blocks ): void {
		foreach ( $blocks as $block ) {
			self::collect( $block );
			self::walk( $block['innerBlocks'] ?? array() );
		}
	}

	public static function output_head(): void {
		$post = is_singular() ? get_queried_object() : null;
		if ( $post instanceof WP_Post && ( str_contains( $post->post_content, 'pbb-' ) || str_contains( $post->post_content, 'page-block' ) ) ) {
			self::walk( parse_blocks( $post->post_content ) );
		}
		// Theme regions and hook positions that render on this request.
		$theme_builder = function_exists( 'gt_pb_theme_builder' ) ? gt_pb_theme_builder() : null;
		if ( $theme_builder ) {
			foreach ( $theme_builder->matching_positioned_blocks() as $row ) {
				self::collect_html( (string) ( $row->content ?? '' ) );
			}
		}
		self::print_css();
	}

	public static function print_css(): void {
		self::resolve_wanted();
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
