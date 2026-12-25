const { test, expect, createCli, signIn } = require( './utils' );

const cli = createCli();

async function fetchRestNonce( page ) {
	const response = await page.goto(
		'/wp-admin/admin-ajax.php?action=rest-nonce'
	);
	return response.text();
}

test.describe.serial( 'Abilities API', () => {
	const username = `wpau-abilities-${ Date.now() }`;
	let userId = 0;

	test.beforeAll( () => {
		userId = Number(
			cli.createUsers(
				{ [ username ]: 'pending' },
				`echo $ids['${ username }'];`
			)
		);
	} );

	test.afterAll( () => cli.deleteUsers( [ username ] ) );

	test( 'get-pending-users ability lists who waits for approval', async ( {
		adminPage: page,
	} ) => {
		cli.setStatuses( { [ username ]: 'pending' } );
		const response = await page.request.get(
			'/wp-json/wp-abilities/v1/abilities/wp-approve-user/get-pending-users/run',
			{ headers: { 'X-WP-Nonce': await fetchRestNonce( page ) } }
		);

		expect( response.status() ).toBe( 200 );
		expect( await response.json() ).toMatchObject( {
			total: 1,
			users: [ { user_id: userId, username } ],
		} );
	} );

	test( 'approve ability flips user meta to approved', async ( {
		adminPage: page,
	} ) => {
		const nonce = await fetchRestNonce( page );

		const result = await page.evaluate(
			async ( { id, restNonce } ) => {
				const response = await fetch(
					'/wp-json/wp-abilities/v1/abilities/wp-approve-user/approve/run',
					{
						method: 'POST',
						credentials: 'same-origin',
						headers: {
							'Content-Type': 'application/json',
							'X-WP-Nonce': restNonce,
						},
						body: JSON.stringify( {
							input: { user_id: id },
						} ),
					}
				);
				return {
					status: response.status,
					body: await response.json(),
				};
			},
			{ id: userId, restNonce: nonce }
		);

		expect( result.status ).toBe( 200 );
		expect( result.body ).toMatchObject( {
			success: true,
			user_id: userId,
			status: 'approved',
		} );

		expect( cli.getStatuses( [ username ] ) ).toEqual( [ 'approved' ] );
	} );

	test( 'unapprove ability flips user meta to unapproved, for admins only', async ( {
		adminPage: page,
		browser,
	} ) => {
		const run = async ( targetPage ) => {
			const nonce = await fetchRestNonce( targetPage );
			return targetPage.evaluate(
				async ( { id, restNonce } ) => {
					const response = await fetch(
						'/wp-json/wp-abilities/v1/abilities/wp-approve-user/unapprove/run',
						{
							method: 'POST',
							credentials: 'same-origin',
							headers: {
								'Content-Type': 'application/json',
								'X-WP-Nonce': restNonce,
							},
							body: JSON.stringify( { input: { user_id: id } } ),
						}
					);
					return {
						status: response.status,
						body: await response.json(),
					};
				},
				{ id: userId, restNonce: nonce }
			);
		};
		// The previous test approved this user, so they can log in.
		const context = await browser.newContext();
		const userPage = await context.newPage();
		await signIn( context, username );
		expect( ( await run( userPage ) ).status ).toBe( 403 );
		expect( cli.getStatuses( [ username ] ) ).toEqual( [ 'approved' ] );
		await context.close();

		const result = await run( page );
		expect( result.status ).toBe( 200 );
		expect( result.body ).toMatchObject( {
			success: true,
			user_id: userId,
			status: 'unapproved',
		} );
		expect( cli.getStatuses( [ username ] ) ).toEqual( [ 'unapproved' ] );
	} );
} );
