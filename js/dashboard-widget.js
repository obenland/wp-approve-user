( function () {
	'use strict';

	const widget = document.getElementById( 'wpau_pending_users' );
	if ( ! widget ) {
		return;
	}

	const i18n = window.wp_approve_user_dashboard || {};

	// Responses can arrive out of order, and an older one still has these users as pending.
	const reviewed = new Set();

	widget.addEventListener( 'click', function ( event ) {
		const button = event.target.closest( '[data-wpau-action]' );
		if ( ! button || ! widget.contains( button ) ) {
			return;
		}
		event.preventDefault();

		const row = button.closest( '.wpau-pending-row' );
		if ( ! row ) {
			return;
		}
		runAction( row, button.dataset.wpauAction );
	} );

	function runAction( row, action ) {
		const userId = row.dataset.userId;
		const nonce =
			action === 'approve'
				? row.dataset.nonceApprove
				: row.dataset.nonceUnapprove;

		toggleButtons( row, true );
		clearError( row );

		postForm( i18n.ajaxurl, {
			action: 'wpau_dashboard_' + action,
			user_id: userId,
			nonce,
		} )
			.then( function ( response ) {
				if ( ! response || ! response.success ) {
					showError(
						row,
						response &&
							response.data &&
							response.data.code === 'cap'
							? i18n.errorPermission
							: i18n.errorGeneric,
						action
					);
					return;
				}
				removeRow( row, response.data );
			} )
			.catch( function ( error ) {
				/* eslint-disable-next-line no-console */
				console.error( 'WPAU dashboard widget', error );
				showError( row, i18n.errorGeneric, action );
			} );
	}

	function removeRow( row, data ) {
		// Keep the timeout in sync with the CSS .is-removing transition duration.
		const list = row.parentNode;
		row.classList.add( 'is-removing' );
		window.setTimeout( function () {
			list.removeChild( row );
			reviewed.add( row.dataset.userId );
			refill( list, data.next_rows );
			updateFooter( data );
		}, 200 );
	}

	/**
	 * Fills the list up with the next users, or says that nobody is waiting.
	 *
	 * @param {HTMLElement} list List of pending users.
	 * @param {string}      html Rows of the next users.
	 */
	function refill( list, html ) {
		const template = document.createElement( 'template' );
		template.innerHTML = html;

		for ( const row of Array.from( template.content.children ) ) {
			const { userId } = row.dataset;
			if (
				list.children.length < i18n.rows &&
				! reviewed.has( userId ) &&
				! list.querySelector( '[data-user-id="' + userId + '"]' )
			) {
				list.appendChild( row );
			}
		}

		if ( ! list.children.length ) {
			const empty = document.createElement( 'p' );
			empty.className = 'wpau-widget-empty';
			empty.textContent = i18n.emptyMessage;
			list.replaceWith( empty );
		}
	}

	function updateFooter( data ) {
		const footer = widget.querySelector( '.wpau-widget-footer' );
		if ( ! footer ) {
			return;
		}
		if ( data.pending_count <= 0 ) {
			footer.parentNode.removeChild( footer );
			return;
		}
		const link = footer.querySelector( 'a' );
		if ( link ) {
			link.textContent = data.pending_label;
		}
	}

	function showError( row, message, action ) {
		toggleButtons( row, false );
		const notice = document.createElement( 'div' );
		notice.className = 'notice notice-error inline wpau-widget-error';
		notice.setAttribute( 'role', 'alert' );
		notice.textContent = message + ' ';
		const retry = document.createElement( 'a' );
		retry.href = '#';
		retry.textContent = i18n.retryLabel;
		retry.addEventListener( 'click', function ( event ) {
			event.preventDefault();
			notice.parentNode.removeChild( notice );
			runAction( row, action );
		} );
		notice.appendChild( retry );
		row.appendChild( notice );
	}

	function clearError( row ) {
		const existing = row.querySelector( '.wpau-widget-error' );
		if ( existing ) {
			existing.parentNode.removeChild( existing );
		}
	}

	function toggleButtons( row, disabled ) {
		row.querySelectorAll( 'button' ).forEach( function ( btn ) {
			btn.disabled = disabled;
		} );
	}

	function postForm( url, params ) {
		const body = new URLSearchParams();
		Object.keys( params ).forEach( function ( key ) {
			if ( params[ key ] !== undefined && params[ key ] !== null ) {
				body.append( key, params[ key ] );
			}
		} );

		return window
			.fetch( url, {
				method: 'POST',
				credentials: 'same-origin',
				body,
			} )
			.then( function ( response ) {
				return response.json().catch( function () {
					// Non-JSON body (HTML error page, auth redirect, proxy
					// interception). Surface the HTTP status so the caller can
					// distinguish transport from application failures.
					const err = new Error( 'Non-JSON response' );
					err.status = response.status;
					throw err;
				} );
			} );
	}
} )();
