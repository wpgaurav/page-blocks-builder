<?php
/**
 * Theme building: render library page blocks into theme regions and hooks.
 *
 * Two placement systems share the block's `position` field:
 *
 * 1. Hook positions (wp_head, wp_body_open, wp_footer, loop_start, …)
 *    auto-render on their action; `the_content_before/after` apply via
 *    the the_content filter.
 *
 * 2. Theme regions (`region:header`, `region:footer`, …) render wherever
 *    the theme calls `gt_pb_region( 'header' )`. A minimal hybrid theme
 *    can be nothing but region calls:
 *
 *        <?php gt_pb_region( 'header' ); ?>
 *        <main><?php the_content(); ?></main>
 *        <?php gt_pb_region( 'footer' ); ?>
 *
 * Blocks render in `priority ASC` order within a position.
 *
 * @since 2.6.0
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class gt_pb_theme_builder {

	/**
	 * @var gt_pb_db
	 */
	private $db;

	/**
	 * @var GT_Page_Blocks_Builder
	 */
	private $plugin;

	/**
	 * Published positioned blocks, grouped by position. Null until loaded.
	 *
	 * @var array<string, array<int, object>>|null
	 */
	private $positioned = null;

	public function __construct( gt_pb_db $db, $plugin ) {
		$this->db = $db;
		$this->plugin = $plugin;

		add_filter( 'gt_pb_positions', array( $this, 'add_region_positions' ) );

		// Front end only — wire hook positions just before the template loads.
		add_action( 'template_redirect', array( $this, 'wire_hooks' ), 5 );
	}

	/**
	 * Region positions offered in the position dropdown.
	 */
	public function add_region_positions( array $positions ): array {
		$regions = array(
			'region:header'         => __( 'Theme region: Header', 'page-blocks-builder' ),
			'region:hero'           => __( 'Theme region: Hero', 'page-blocks-builder' ),
			'region:before_content' => __( 'Theme region: Before content', 'page-blocks-builder' ),
			'region:after_content'  => __( 'Theme region: After content', 'page-blocks-builder' ),
			'region:sidebar'        => __( 'Theme region: Sidebar', 'page-blocks-builder' ),
			'region:footer'         => __( 'Theme region: Footer', 'page-blocks-builder' ),
			'region:404'            => __( 'Theme region: 404 page', 'page-blocks-builder' ),
		);
		return array_merge( $positions, $regions );
	}

	/**
	 * Lazy-load published positioned blocks grouped by position.
	 *
	 * @return array<string, array<int, object>>
	 */
	/**
	 * IDs of every block that renders through a theme position or region.
	 *
	 * These never appear in post_content, so a usage scan over posts alone
	 * reports them as unused however many pages they render on.
	 *
	 * @since 3.0.0
	 * @return array<int,int>
	 */
	public function positioned_block_ids(): array {
		$ids = array();

		foreach ( $this->db->get_positioned_blocks() as $block ) {
			$ids[] = (int) $block->id;
		}

		return $ids;
	}

	private function positioned_blocks(): array {
		if ( $this->positioned !== null ) {
			return $this->positioned;
		}

		$this->positioned = array();
		foreach ( $this->db->get_positioned_blocks() as $block ) {
			$this->positioned[ (string) $block->position ][] = $block;
		}

		return $this->positioned;
	}

	/**
	 * Published positioned blocks whose display conditions match this
	 * request, across every hook position and theme region. Lets <head>
	 * code see what will render later in the page.
	 *
	 * @since 4.4.0
	 * @return array<int,object>
	 */
	public function matching_positioned_blocks(): array {
		if ( is_admin() ) {
			return array();
		}
		$matched = array();
		foreach ( $this->positioned_blocks() as $blocks ) {
			foreach ( $blocks as $block ) {
				if ( $this->matches_conditions( $block ) ) {
					$matched[] = $block;
				}
			}
		}
		return $matched;
	}

	/**
	 * Hook positioned blocks into their actions/filters on the front end.
	 */
	public function wire_hooks(): void {
		if ( is_admin() ) {
			return;
		}

		$grouped = $this->positioned_blocks();
		if ( empty( $grouped ) ) {
			return;
		}

		$that = $this;

		foreach ( $grouped as $position => $blocks ) {
			if ( strpos( $position, 'region:' ) === 0 ) {
				continue; // Regions render where the theme calls gt_pb_region().
			}

			if ( $position === 'the_content_before' || $position === 'the_content_after' ) {
				continue; // Handled by the the_content filter below.
			}

			add_action( $position, function() use ( $that, $position ) {
				$that->render_position( $position );
			}, 10 );
		}

		if ( isset( $grouped['the_content_before'] ) || isset( $grouped['the_content_after'] ) ) {
			add_filter( 'the_content', function( $content ) use ( $that ) {
				if ( ! is_singular() || ! in_the_loop() || ! is_main_query() ) {
					return $content;
				}
				return $that->capture_position( 'the_content_before' )
					. $content
					. $that->capture_position( 'the_content_after' );
			}, 12 );
		}
	}

	/**
	 * Echo all blocks assigned to a raw position key.
	 */
	public function render_position( string $position ): void {
		$grouped = $this->positioned_blocks();
		if ( empty( $grouped[ $position ] ) ) {
			return;
		}

		foreach ( $grouped[ $position ] as $block ) {
			if ( ! $this->matches_conditions( $block ) ) {
				continue;
			}

			// phpcs:ignore WordPress.Security.EscapeOutput -- block markup, escaped at render
			echo $this->plugin->render_library_block( $block );
		}
	}

	/**
	 * Whether a positioned block's display conditions match this request.
	 *
	 * Conditions are stored as
	 * `{ post_types: [...], page_types: [...], post_ids: [...] }`. Each group
	 * that is non-empty must match (AND between groups, OR inside a group);
	 * an empty or absent set means "show everywhere".
	 *
	 * @since 2.7.0
	 */
	public function matches_conditions( object $block ): bool {
		$raw = (string) ( $block->conditions ?? '' );
		if ( '' === $raw ) {
			return true;
		}

		$rules = json_decode( $raw, true );
		if ( ! is_array( $rules ) ) {
			return true;
		}

		$post_types = array_filter( (array) ( $rules['post_types'] ?? array() ) );
		$page_types = array_filter( (array) ( $rules['page_types'] ?? array() ) );
		$post_ids   = array_filter( array_map( 'absint', (array) ( $rules['post_ids'] ?? array() ) ) );

		if ( $post_types ) {
			$current = get_post_type();
			if ( ! $current || ! in_array( $current, $post_types, true ) ) {
				return false;
			}
		}

		if ( $page_types && ! $this->matches_page_type( $page_types ) ) {
			return false;
		}

		if ( $post_ids ) {
			$id = get_queried_object_id();
			if ( ! $id || ! in_array( (int) $id, $post_ids, true ) ) {
				return false;
			}
		}

		return (bool) apply_filters( 'gt_pb_block_conditions_match', true, $block, $rules );
	}

	/**
	 * Whether the current request matches any of the given page types.
	 *
	 * @param array<int,string> $page_types Page type keys.
	 */
	private function matches_page_type( array $page_types ): bool {
		$checks = array(
			'front_page' => 'is_front_page',
			'blog'       => 'is_home',
			'singular'   => 'is_singular',
			'single'     => 'is_single',
			'page'       => 'is_page',
			'archive'    => 'is_archive',
			'category'   => 'is_category',
			'tag'        => 'is_tag',
			'tax'        => 'is_tax',
			'author'     => 'is_author',
			'date'       => 'is_date',
			'search'     => 'is_search',
			'404'        => 'is_404',
			'attachment' => 'is_attachment',
		);

		foreach ( $page_types as $type ) {
			$fn = $checks[ $type ] ?? '';
			if ( $fn && call_user_func( $fn ) ) {
				return true;
			}
		}

		return false;
	}

	/**
	 * Return (not echo) the rendered output for a position.
	 */
	public function capture_position( string $position ): string {
		ob_start();
		$this->render_position( $position );
		return (string) ob_get_clean();
	}

	/**
	 * Whether any published block is assigned to a theme region.
	 */
	public function has_region( string $name ): bool {
		$grouped = $this->positioned_blocks();
		$blocks  = $grouped[ 'region:' . $name ] ?? array();

		foreach ( $blocks as $block ) {
			if ( $this->matches_conditions( $block ) ) {
				return true;
			}
		}

		return false;
	}

	/**
	 * Render a theme region (all blocks assigned to region:<name>).
	 */
	public function render_region( string $name, array $args = array() ): void {
		if ( ! $this->has_region( $name ) ) {
			return;
		}

		$wrap = ! isset( $args['wrap'] ) || $args['wrap'];
		if ( $wrap ) {
			printf( '<div class="gt-pb-region gt-pb-region--%s">', esc_attr( sanitize_html_class( $name ) ) );
		}

		$this->render_position( 'region:' . $name );

		if ( $wrap ) {
			echo '</div>';
		}
	}
}

if ( ! function_exists( 'gt_pb_theme_builder' ) ) {
	/**
	 * Access the theme builder instance (set by the plugin at boot).
	 */
	function gt_pb_theme_builder(): ?gt_pb_theme_builder {
		global $gt_pb_theme_builder;
		return ( $gt_pb_theme_builder instanceof gt_pb_theme_builder ) ? $gt_pb_theme_builder : null;
	}
}

if ( ! function_exists( 'gt_pb_region' ) ) {
	/**
	 * Theme API: render a Page Blocks region.
	 *
	 *     gt_pb_region( 'header' );
	 *     gt_pb_region( 'footer', array( 'wrap' => false ) );
	 */
	function gt_pb_region( string $name, array $args = array() ): void {
		$builder = gt_pb_theme_builder();
		if ( $builder ) {
			$builder->render_region( $name, $args );
		}
	}
}

if ( ! function_exists( 'gt_pb_has_region' ) ) {
	/**
	 * Theme API: whether a region has published blocks.
	 */
	function gt_pb_has_region( string $name ): bool {
		$builder = gt_pb_theme_builder();
		return $builder ? $builder->has_region( $name ) : false;
	}
}
