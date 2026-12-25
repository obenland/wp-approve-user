/**
 * Login gate coverage.
 *
 * approve-user.spec.js already covers the pending-user block and the approved
 * user being able to reach wp-admin. This spec adds the unapproved case and
 * asserts that the rejection path adds the shake error class to the form (per
 * shake_error_codes() registering wpau_confirmation_error).
 */
const { test, expect, createCli, logIn } = require( './utils' );

const cli = createCli();

test.describe.serial( 'WP Approve User — login gate', () => {
	const stamp = Date.now();
	const unapprovedUser = `wpau-login-unapproved-${ stamp }`;
	const pendingUser = `wpau-login-pending-${ stamp }`;
	const noMetaUser = `wpau-login-no-meta-${ stamp }`;

	test.beforeAll( () =>
		cli.createUsers( {
			[ unapprovedUser ]: 'unapproved',
			[ pendingUser ]: 'pending',
			// Without a status, the login takes a branch of its own.
			[ noMetaUser ]: null,
		} )
	);
	test.afterAll( () =>
		cli.deleteUsers( [ unapprovedUser, pendingUser, noMetaUser ] )
	);

	test( 'unapproved user is blocked from logging in', async ( { page } ) => {
		await logIn( page, unapprovedUser );

		await expect( page.locator( '#login_error' ) ).toContainText(
			'Your account must be confirmed before you can log in.'
		);
		// We never reached wp-admin.
		await expect( page ).toHaveURL( /wp-login\.php/ );
	} );

	test( 'rejection adds the shake class to the login form', async ( {
		page,
	} ) => {
		await logIn( page, pendingUser );

		// shake_error_codes() registers wpau_confirmation_error, which causes
		// core to inject an inline script that adds the shake class to the
		// first form on the page.
		await expect( page.locator( '#loginform' ) ).toHaveClass( /shake/ );
	} );

	test( 'user with no wp-approve-user meta can still log in', async ( {
		page,
	} ) => {
		await logIn( page, noMetaUser );

		await expect( page ).toHaveURL( /wp-admin/ );
	} );
} );
