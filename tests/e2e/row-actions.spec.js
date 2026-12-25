/**
 * Row action coverage for the users.php screen.
 *
 * Complements approve-user.spec.js (which already covers the pending → approve
 * row action) by exercising the unapprove → approve flow, the approved →
 * unapprove flow, the per-status visibility rules, and the rule that the
 * current user never sees row actions on their own row.
 */
const { test, expect, createCli } = require( './utils' );

const cli = createCli();

test.use( { jsCoverage: true } );

test.describe.serial( 'WP Approve User — row action visibility', () => {
	const stamp = Date.now();
	const pendingUser = `wpau-row-pending-${ stamp }`;
	const approvedUser = `wpau-row-approved-${ stamp }`;
	const unapprovedUser = `wpau-row-unapproved-${ stamp }`;

	test.beforeAll( () =>
		cli.createUsers( {
			[ pendingUser ]: 'pending',
			[ approvedUser ]: 'approved',
			[ unapprovedUser ]: 'unapproved',
		} )
	);
	test.afterAll( () =>
		cli.deleteUsers( [ pendingUser, approvedUser, unapprovedUser ] )
	);

	test( 'pending user shows both Approve and Unapprove row links', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/users.php?role=wpau_pending' );

		const userRow = page.locator( '#the-list tr', {
			hasText: pendingUser,
		} );
		await expect( userRow ).toBeVisible();
		await userRow.hover();

		await expect( userRow.locator( 'a.submitapprove' ) ).toBeVisible();
		await expect( userRow.locator( 'a.submitunapprove' ) ).toBeVisible();
	} );

	test( 'approved user only shows the Unapprove row link', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/users.php' );

		const userRow = page.locator( '#the-list tr', {
			hasText: approvedUser,
		} );
		await expect( userRow ).toBeVisible();
		await userRow.hover();

		await expect( userRow.locator( 'a.submitapprove' ) ).toHaveCount( 0 );
		await expect( userRow.locator( 'a.submitunapprove' ) ).toBeVisible();
	} );

	test( 'unapproved user only shows the Approve row link', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/users.php?role=wpau_unapproved' );

		const userRow = page.locator( '#the-list tr', {
			hasText: unapprovedUser,
		} );
		await expect( userRow ).toBeVisible();
		await userRow.hover();

		await expect( userRow.locator( 'a.submitapprove' ) ).toBeVisible();
		await expect( userRow.locator( 'a.submitunapprove' ) ).toHaveCount( 0 );
	} );

	test( 'rows of pending and unapproved users are highlighted', async ( {
		adminPage: page,
	} ) => {
		await page.goto( `/wp-admin/users.php?s=${ stamp }` );
		const row = ( user ) =>
			page.locator( '#the-list tr', { hasText: user } );

		await expect( row( pendingUser ) ).toHaveCSS(
			'background-color',
			'rgb(255, 255, 224)'
		);
		await expect( row( unapprovedUser ) ).toHaveCSS(
			'background-color',
			'rgb(250, 175, 170)'
		);
		await expect( row( approvedUser ) ).not.toHaveAttribute(
			'style',
			/background-color/
		);
	} );

	test( 'admin does not see approve/unapprove links on their own row', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/users.php' );

		const adminRow = page
			.locator( '#the-list tr', { hasText: 'admin' } )
			.first();
		await expect( adminRow ).toBeVisible();
		await adminRow.hover();

		await expect( adminRow.locator( 'a.submitapprove' ) ).toHaveCount( 0 );
		await expect( adminRow.locator( 'a.submitunapprove' ) ).toHaveCount(
			0
		);
	} );

	test( 'admin approves an unapproved user via the row action', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/users.php?role=wpau_unapproved' );

		const userRow = page.locator( '#the-list tr', {
			hasText: unapprovedUser,
		} );
		await expect( userRow ).toBeVisible();
		await userRow.hover();
		await userRow.locator( 'a.submitapprove' ).click();

		await expect(
			page.locator( '#setting-error-wpau-approved' )
		).toContainText( /user approved\./i );

		// Verify the meta state actually flipped.
		expect( cli.getStatuses( [ unapprovedUser ] ) ).toEqual( [
			'approved',
		] );
	} );

	test( 'admin unapproves an approved user via the row action', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/users.php' );

		const userRow = page.locator( '#the-list tr', {
			hasText: approvedUser,
		} );
		await expect( userRow ).toBeVisible();
		await userRow.hover();
		await userRow.locator( 'a.submitunapprove' ).click();

		await expect(
			page.locator( '#setting-error-wpau-unapproved' )
		).toContainText( /user unapproved\./i );

		expect( cli.getStatuses( [ approvedUser ] ) ).toEqual( [
			'unapproved',
		] );
	} );
} );
