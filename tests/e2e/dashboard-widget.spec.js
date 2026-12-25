/**
 * Dashboard widget coverage.
 *
 * Seeds pending users, loads /wp-admin/, and drives the inline approve/reject
 * actions end-to-end through the AJAX handlers.
 */
const { test, expect, createCli } = require( './utils' );

const cli = createCli();

test.describe.serial( 'WP Approve User — dashboard widget', () => {
	const stamp = Date.now();
	const approveUser = `wpau-dash-approve-${ stamp }`;
	const rejectUser = `wpau-dash-reject-${ stamp }`;
	const extraUser = `wpau-dash-extra-${ stamp }`;

	test.beforeAll( () =>
		cli.createUsers( {
			[ approveUser ]: 'pending',
			[ rejectUser ]: 'pending',
			[ extraUser ]: 'pending',
		} )
	);
	test.afterAll( () =>
		cli.deleteUsers( [ approveUser, rejectUser, extraUser ] )
	);

	test( 'widget lists pending users with per-row actions', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/' );

		const widget = page.locator( '#wpau_pending_users' );
		await expect( widget ).toBeVisible();
		await expect( widget.locator( 'h2, .hndle' ).first() ).toContainText(
			'Pending User Approvals'
		);

		const approveRow = widget.locator(
			`li.wpau-pending-row:has-text("${ approveUser }@example.test")`
		);
		await expect( approveRow ).toBeVisible();
		await expect(
			approveRow.locator( '[data-wpau-action="approve"]' )
		).toBeVisible();
		await expect(
			approveRow.locator( '[data-wpau-action="unapprove"]' )
		).toBeVisible();

		// The list shows everyone, so there is no more to view.
		await expect( widget.locator( '.wpau-widget-footer' ) ).toBeHidden();
	} );

	test( 'approve from the widget flips the user and removes the row', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/' );

		const row = page.locator(
			`li.wpau-pending-row:has-text("${ approveUser }@example.test")`
		);
		await expect( row ).toBeVisible();

		await row.locator( '[data-wpau-action="approve"]' ).click();
		await expect( row ).toHaveCount( 0, { timeout: 5000 } );

		expect( cli.getStatuses( [ approveUser ] ) ).toEqual( [ 'approved' ] );
	} );

	test( 'reject from the widget flips the user to unapproved', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/' );

		const row = page.locator(
			`li.wpau-pending-row:has-text("${ rejectUser }@example.test")`
		);
		await expect( row ).toBeVisible();

		await row.locator( '[data-wpau-action="unapprove"]' ).click();
		await expect( row ).toHaveCount( 0, { timeout: 5000 } );

		expect( cli.getStatuses( [ rejectUser ] ) ).toEqual( [ 'unapproved' ] );
	} );
} );
