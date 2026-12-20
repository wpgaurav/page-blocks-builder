<?php
/**
 * Template Name: Blank canvas (no header or footer)
 * Template Post Type: post, page, product, snippet, ebook, study_notes, deal, fluent-products, landing_page, portfolio, event, course, lesson
 *
 * Removes theme header, footer, title, and content width constraints.
 * Retains head, body, wp_head, and wp_footer for SEO, scripts, and styles.
 *
 * @package GT_Page_Blocks_Builder
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

require_once dirname( __DIR__ ) . '/includes/template-main-attributes.php';
?>
<!doctype html>
<html <?php language_attributes(); ?>>
<head>
	<meta charset="<?php bloginfo( 'charset' ); ?>">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<?php wp_head(); ?>
</head>
<body <?php body_class( 'page-blocks-full-builder' ); ?>>
<?php wp_body_open(); ?>

<main <?php echo gt_pb_main_attributes( array( 'id' => 'main', 'class' => 'page-blocks-main', 'role' => 'main' ) ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- escaped in the helper. ?>>
	<?php
	while ( have_posts() ) :
		the_post();
		the_content();
	endwhile;
	?>
</main>

<?php wp_footer(); ?>
</body>
</html>
