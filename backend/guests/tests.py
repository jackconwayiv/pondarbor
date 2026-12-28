from django.test import TestCase
from rest_framework.test import APIClient

from guests.identity import GUEST_TOKEN_HEADER, hash_guest_secret
from guests.models import GuestIdentity
from onesenough.models import OnesEnoughPlayer
from users.models import User


def _approved_user(email: str) -> User:
    user = User.objects.create_user(email=email, password="unused")
    user.account_status = User.AccountStatus.APPROVED
    user.save(update_fields=["account_status"])
    return user


def _guest_headers(secret: str) -> dict:
    return {"HTTP_X_PONDARBOR_GUEST_TOKEN": secret}


class GuestIdentityTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def test_ensure_mints_identity_and_stores_hash_only(self):
        response = self.client.post("/api/v1/guests/ensure/", format="json")
        self.assertEqual(response.status_code, 200, response.content)
        secret = response.json()["guest_secret"]
        self.assertTrue(secret)
        guest = GuestIdentity.objects.get()
        self.assertEqual(guest.secret_hash, hash_guest_secret(secret))
        self.assertNotEqual(guest.secret_hash, secret)

        again = self.client.post(
            "/api/v1/guests/ensure/",
            format="json",
            HTTP_X_PONDARBOR_GUEST_TOKEN=secret,
        )
        self.assertEqual(again.status_code, 200, again.content)
        self.assertNotIn("guest_secret", again.json())
        self.assertEqual(GuestIdentity.objects.count(), 1)
        self.assertEqual(again.json()["guest_id"], guest.id)

    def test_guest_token_does_not_authenticate_login_only_endpoints(self):
        minted = self.client.post("/api/v1/guests/ensure/", format="json")
        secret = minted.json()["guest_secret"]
        headers = {f"HTTP_{GUEST_TOKEN_HEADER.upper().replace('-', '_')}": secret}

        create = self.client.post("/api/v1/onesenough/sessions/", {"display_name": "Host"}, format="json", **headers)
        self.assertIn(create.status_code, (401, 403), create.content)

        stats = self.client.get("/api/v1/onesenough/lifetime-stats/", **headers)
        self.assertIn(stats.status_code, (401, 403), stats.content)

        solo = self.client.get("/api/v1/queries/solo/", **headers)
        self.assertIn(solo.status_code, (401, 403), solo.content)

        me = self.client.get("/api/v1/users/me/", **headers)
        self.assertIn(me.status_code, (401, 403), me.content)

    def test_unknown_token_mints_a_new_identity(self):
        response = self.client.post(
            "/api/v1/guests/ensure/",
            format="json",
            HTTP_X_PONDARBOR_GUEST_TOKEN="not-a-real-guest-token",
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.json().get("guest_secret"))
        self.assertEqual(GuestIdentity.objects.count(), 1)

    def _host_room(self) -> str:
        host = _approved_user("host-guest@example.com")
        client = APIClient()
        client.force_authenticate(host)
        created = client.post("/api/v1/onesenough/sessions/", {"display_name": "Host"}, format="json")
        self.assertEqual(created.status_code, 201, created.content)
        return created.json()["short_code"]

    def test_guest_can_rejoin_and_second_join_reclaims_same_seat(self):
        code = self._host_room()
        secret = self.client.post("/api/v1/guests/ensure/", format="json").json()["guest_secret"]
        headers = _guest_headers(secret)
        joined = self.client.post(
            f"/api/v1/onesenough/sessions/{code}/join/",
            {"display_name": "Ada"},
            format="json",
            **headers,
        )
        self.assertEqual(joined.status_code, 201, joined.content)
        player_secret = joined.json()["player_secret"]
        seat = OnesEnoughPlayer.objects.get(session__short_code=code, display_name="Ada")
        self.assertIsNotNone(seat.guest_id)

        again = self.client.post(
            f"/api/v1/onesenough/sessions/{code}/join/",
            {"display_name": "Other"},
            format="json",
            **headers,
        )
        self.assertEqual(again.status_code, 200, again.content)
        self.assertEqual(again.json()["player_secret"], player_secret)
        self.assertEqual(OnesEnoughPlayer.objects.filter(session__short_code=code, display_name="Ada").count(), 1)

        rejoined = self.client.post(
            f"/api/v1/onesenough/sessions/{code}/rejoin/",
            format="json",
            **headers,
        )
        self.assertEqual(rejoined.status_code, 200, rejoined.content)
        self.assertEqual(rejoined.json()["player_secret"], player_secret)

        other_client = APIClient()
        other = other_client.post("/api/v1/guests/ensure/", format="json").json()["guest_secret"]
        denied = other_client.post(
            f"/api/v1/onesenough/sessions/{code}/rejoin/",
            format="json",
            **_guest_headers(other),
        )
        self.assertEqual(denied.status_code, 404, denied.content)

        mine = self.client.get("/api/v1/onesenough/sessions/mine/", **headers)
        self.assertEqual(mine.status_code, 200, mine.content)
        rows = mine.json()["open_lobby"]
        self.assertEqual(rows[0]["player_secret"], player_secret)

    def test_login_claims_guest_seats_without_granting_guest_login(self):
        code = self._host_room()
        secret = self.client.post("/api/v1/guests/ensure/", format="json").json()["guest_secret"]
        joined = self.client.post(
            f"/api/v1/onesenough/sessions/{code}/join/",
            {"display_name": "Bea"},
            format="json",
            **_guest_headers(secret),
        )
        self.assertEqual(joined.status_code, 201, joined.content)
        seat = OnesEnoughPlayer.objects.get(session__short_code=code, display_name="Bea")
        self.assertIsNone(seat.user_id)

        user = _approved_user("claim@example.com")
        from django.test import RequestFactory

        from guests.identity import claim_guest_seats_for_user, resolve_guest

        request = RequestFactory().post("/api/v1/users/bootstrap/")
        request.META["HTTP_X_PONDARBOR_GUEST_TOKEN"] = secret
        claim_guest_seats_for_user(resolve_guest(request), user)
        seat.refresh_from_db()
        self.assertEqual(seat.user_id, user.id)

        blocked = self.client.get("/api/v1/users/me/", **_guest_headers(secret))
        self.assertIn(blocked.status_code, (401, 403), blocked.content)

        auth = APIClient()
        auth.force_authenticate(user)
        rejoined = auth.post(f"/api/v1/onesenough/sessions/{code}/rejoin/", format="json")
        self.assertEqual(rejoined.status_code, 200, rejoined.content)
        self.assertEqual(rejoined.json()["player_secret"], joined.json()["player_secret"])
