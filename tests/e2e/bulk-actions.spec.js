/**
 * Bulk action coverage for the users.php screen.
 *
 * Each describe block creates its own fixture users so the tests can run in
 * any order without bleeding state. The post-action URL assertions verify the
 * "stay on the role view if there are remaining users, otherwise return to All
 * Users" behaviour from has_remaining_users().
 */
const { test, expect, createCli } = require( './utils' );

const cli = createCli();

async function selectRow( page, username ) {
	const row = page.locator( '#the-list tr', { hasText: username } );
	await expect( row ).toBeVisible();
	await row.locator( 'input[type="checkbox"][name="users[]"]' ).check();
}

async function applyBulkAction( page, value ) {
	await page.locator( 'select[name="action"]' ).selectOption( value );
	await page.locator( '#doaction' ).click();
}

test.describe
	.serial( 'WP Approve User — bulk approve from Pending view', () => {
	const stamp = Date.now();
	const userA = `wpau-bulk-pa-${ stamp }`;
	const userB = `wpau-bulk-pb-${ stamp }`;

	test.beforeAll( () =>
		cli.createUsers( {
			[ userA ]: 'pending',
			[ userB ]: 'pending',
		} )
	);
	test.afterAll( () => cli.deleteUsers( [ userA, userB ] ) );

	test( 'admin bulk approves pending users and notice reflects the count', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/users.php?role=wpau_pending' );

		await selectRow( page, userA );
		await selectRow( page, userB );
		await applyBulkAction( page, 'wpau_bulk_approve' );

		const notice = page.locator( '#setting-error-wpau-approved' );
		await expect( notice ).toContainText( /2 users approved\./i );

		// With no remaining pending users, we should be back on All Users.
		await expect( page ).toHaveURL( /\/wp-admin\/users\.php/ );
		await expect( page ).not.toHaveURL( /role=wpau_pending/ );

		expect( cli.getStatuses( [ userA, userB ] ) ).toEqual( [
			'approved',
			'approved',
		] );
	} );
} );

test.describe
	.serial( 'WP Approve User — bulk approve from Unapproved view', () => {
	const stamp = Date.now();
	const userA = `wpau-bulk-ua-${ stamp }`;
	const userB = `wpau-bulk-ub-${ stamp }`;
	const userC = `wpau-bulk-uc-${ stamp }`;

	test.beforeAll( () =>
		cli.createUsers( {
			[ userA ]: 'unapproved',
			[ userB ]: 'unapproved',
			[ userC ]: 'unapproved',
		} )
	);
	test.afterAll( () => cli.deleteUsers( [ userA, userB, userC ] ) );

	test( 'admin bulk approves a subset and stays on the unapproved view', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/users.php?role=wpau_unapproved' );

		await selectRow( page, userA );
		await selectRow( page, userB );
		await applyBulkAction( page, 'wpau_bulk_approve' );

		await expect(
			page.locator( '#setting-error-wpau-approved' )
		).toContainText( /2 users approved\./i );

		// One unapproved user remains, so we should stay on the role view.
		await expect( page ).toHaveURL( /role=wpau_unapproved/ );

		expect( cli.getStatuses( [ userA, userB, userC ] ) ).toEqual( [
			'approved',
			'approved',
			'unapproved',
		] );
	} );
} );

test.describe
	.serial( 'WP Approve User — bulk unapprove from All Users view', () => {
	const stamp = Date.now();
	const userA = `wpau-bulk-au-${ stamp }`;
	const userB = `wpau-bulk-bu-${ stamp }`;

	test.beforeAll( () =>
		cli.createUsers( {
			[ userA ]: 'approved',
			[ userB ]: 'approved',
		} )
	);
	test.afterAll( () => cli.deleteUsers( [ userA, userB ] ) );

	test( 'admin bulk unapproves users from All Users view', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/users.php' );

		await selectRow( page, userA );
		await selectRow( page, userB );
		await applyBulkAction( page, 'wpau_bulk_unapprove' );

		await expect(
			page.locator( '#setting-error-wpau-unapproved' )
		).toContainText( /2 users unapproved\./i );

		expect( cli.getStatuses( [ userA, userB ] ) ).toEqual( [
			'unapproved',
			'unapproved',
		] );
	} );
} );

test.describe( 'WP Approve User — bulk actions, the site admin and role views', () => {
	const user = `wpau-bulk-s-${ Date.now() }`;

	test.beforeAll( () => cli.createUsers( { [ user ]: 'approved' } ) );
	test.afterAll( () => cli.deleteUsers( [ user ] ) );

	test( 'the menu below the list works, skips the site admin and keeps the role view', async ( {
		adminPage: page,
	} ) => {
		const checkbox = ( name ) =>
			page.getByRole( 'checkbox', { name: `Select ${ name }` } );
		const adminStatus = cli.getStatuses( [ 'admin' ] );
		await page.goto( '/wp-admin/users.php' );
		await checkbox( 'admin' ).check();
		await checkbox( user ).check();
		await page
			.locator( '#bulk-action-selector-bottom' )
			.selectOption( { label: 'Unapprove' } );
		await page.locator( '#doaction2' ).click();
		await expect(
			page.locator( '#setting-error-wpau-unapproved' )
		).toContainText( '1 User unapproved.' );
		expect( cli.getStatuses( [ user, 'admin' ] ) ).toEqual( [
			'unapproved',
			...adminStatus,
		] );

		await page.goto( '/wp-admin/users.php?role=subscriber' );
		await checkbox( user ).check();
		await page
			.locator( '#bulk-action-selector-top' )
			.selectOption( { label: 'Approve' } );
		await page.locator( '#doaction' ).click();
		await expect( page ).toHaveURL( /role=subscriber/ );
		expect( cli.getStatuses( [ user ] ) ).toEqual( [ 'approved' ] );
	} );
} );
