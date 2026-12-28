from django.urls import path

from pondhop.views import (
    create_session,
    create_solo_session,
    hand_state,
    health,
    join_session,
    list_my_sessions,
    rejoin_session,
    my_lifetime_stats,
    resume_host_session,
    session_action,
    session_state,
)

urlpatterns = [
    path("health/", health),
    path("lifetime-stats/", my_lifetime_stats),
    path("sessions/", create_session),
    path("sessions/mine/", list_my_sessions),
    path("sessions/solo/", create_solo_session),
    path("sessions/<str:code>/resume-host/", resume_host_session),
    path("sessions/<str:code>/", session_state),
    path("sessions/<str:code>/join/", join_session),
    path("sessions/<str:code>/rejoin/", rejoin_session),
    path("sessions/<str:code>/hand/", hand_state),
    path("sessions/<str:code>/action/", session_action),
]
