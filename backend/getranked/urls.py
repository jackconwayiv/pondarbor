from django.urls import path

from getranked.views import (
    admin_pending_count,
    admin_topic_detail,
    admin_topics,
    admin_topics_bulk_import,
    create_session,
    hand_state,
    health,
    join_session,
    list_my_sessions,
    rejoin_session,
    my_lifetime_stats,
    propose_topic,
    resume_host_session,
    session_action,
    session_state,
)

urlpatterns = [
    path("health/", health),
    path("pending-count/", admin_pending_count),
    path("topics/", admin_topics),
    path("topics/bulk-import/", admin_topics_bulk_import),
    path("topics/propose/", propose_topic),
    path("topics/<int:topic_id>/", admin_topic_detail),
    path("lifetime-stats/", my_lifetime_stats),
    path("sessions/", create_session),
    path("sessions/mine/", list_my_sessions),
    path("sessions/<str:code>/resume-host/", resume_host_session),
    path("sessions/<str:code>/", session_state),
    path("sessions/<str:code>/join/", join_session),
    path("sessions/<str:code>/rejoin/", rejoin_session),
    path("sessions/<str:code>/hand/", hand_state),
    path("sessions/<str:code>/action/", session_action),
]
