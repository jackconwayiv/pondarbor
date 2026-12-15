from django.urls import path

from blinktwice.views import (
    admin_prompt_detail,
    admin_prompts,
    admin_prompts_bulk_import,
    admin_word_detail,
    admin_words,
    admin_words_bulk_import,
    create_session,
    hand_state,
    health,
    join_session,
    list_my_sessions,
    my_lifetime_stats,
    resume_host_session,
    session_action,
    session_state,
)

urlpatterns = [
    path("health/", health),
    path("words/", admin_words),
    path("words/bulk-import/", admin_words_bulk_import),
    path("words/<int:word_id>/", admin_word_detail),
    path("prompts/", admin_prompts),
    path("prompts/bulk-import/", admin_prompts_bulk_import),
    path("prompts/<int:prompt_id>/", admin_prompt_detail),
    path("lifetime-stats/", my_lifetime_stats),
    path("sessions/", create_session),
    path("sessions/mine/", list_my_sessions),
    path("sessions/<str:code>/resume-host/", resume_host_session),
    path("sessions/<str:code>/", session_state),
    path("sessions/<str:code>/join/", join_session),
    path("sessions/<str:code>/hand/", hand_state),
    path("sessions/<str:code>/action/", session_action),
]
