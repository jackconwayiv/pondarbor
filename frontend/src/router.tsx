import * as Sentry from "@sentry/react";
import type { ReactNode } from "react";
import { isSentryEnabled } from "./sentryConfig";
import { lazy, Suspense, useEffect } from "react";
import { createBrowserRouter, Navigate, Outlet } from "react-router";
import AboutPage from "./AboutPage";
import App from "./App";
import ExplorePage from "./ExplorePage";
import NotFoundPage from "./NotFoundPage";
import ProfilePage from "./ProfilePage";
import RouteErrorPage, { STALE_CHUNK_RELOAD_KEY } from "./RouteErrorPage";
import RouteLoadingFallback from "./RouteLoadingFallback";
import AboutPrivacyPage from "./about/AboutPrivacyPage";
import AboutTermsPage from "./about/AboutTermsPage";
import FriendProfilePage from "./friend/FriendProfilePage";
import AppLayout from "./layout";
import {
  LegacyRedirectPlansWeekDetail,
} from "./meal/mealLegacyRedirects";
import OnboardingPage from "./onboarding/OnboardingPage";
import { resolveOnboardingPath } from "./onboarding/onboardingSteps";
import StaffPage from "./staff/StaffPage";
import StaffRoute from "./staff/StaffRoute";
import { useAppSession } from "./auth/AppSessionContext";

const RecommendationsLayout = lazy(
  () => import("./recommendations/RecommendationsLayout"),
);
const RecommendationsHomePage = lazy(
  () => import("./recommendations/RecommendationsHomePage"),
);
const RecommendationsCategoryPage = lazy(
  () => import("./recommendations/RecommendationsCategoryPage"),
);
const EntryDetailPage = lazy(() => import("./recommendations/EntryDetailPage"));
const AddReviewPage = lazy(() => import("./recommendations/AddReviewPage"));
const RecommendationsAddRedirect = lazy(
  () => import("./recommendations/RecommendationsAddRedirect"),
);
const QuotesFeedPage = lazy(() => import("./quotes/QuotesFeedPage"));
const ZodiacPage = lazy(() => import("./zodiac/ZodiacPage"));
const ActivityCenterPage = lazy(() => import("./activity/ActivityCenterPage"));
const StaffZodiacPage = lazy(() => import("./staff/StaffZodiacPage"));
const ClosetPage = lazy(() => import("./closet/ClosetPage"));
const PeoplePage = lazy(() => import("./people/PeoplePage"));
const GoalsPage = lazy(() => import("./goals/GoalsPage"));
const BooksPage = lazy(() => import("./books/BooksPage"));
const HallOfFamePage = lazy(() => import("./achievements/HallOfFamePage"));
const ScorenadoLayout = lazy(() => import("./scorenado/ScorenadoLayout"));
const ScorenadoPlayPage = lazy(() => import("./scorenado/ScorenadoPlayPage"));
const ScorenadoTemplatesPage = lazy(() => import("./scorenado/ScorenadoTemplatesPage"));
const ScorenadoTemplateEditRedirect = lazy(
  () => import("./scorenado/ScorenadoTemplateEditRedirect"),
);
const ScorenadoHistoryPage = lazy(() => import("./scorenado/ScorenadoHistoryPage"));
const ScorenadoScoreboardPage = lazy(
  () => import("./scorenado/ScorenadoScoreboardPage"),
);
const ClosetItemDetailPage = lazy(
  () => import("./closet/ClosetItemDetailPage"),
);
const SongadayLayout = lazy(() => import("./songaday/SongadayLayout"));
const SongadayPage = lazy(() => import("./songaday/SongadayPage"));
const SongadayArchivePage = lazy(
  () => import("./songaday/SongadayArchivePage"),
);
const SongadayEntryDetailPage = lazy(
  () => import("./songaday/SongadayEntryDetailPage"),
);
const SongadayMonthPlayerPage = lazy(
  () => import("./songaday/SongadayMonthPlayerPage"),
);
const ClickerLayout = lazy(() => import("./clicker/ClickerLayout"));
const ClickerLobbyPage = lazy(() => import("./clicker/ClickerLobbyPage"));
const ClickerGamePage = lazy(() => import("./clicker/ClickerGamePage"));
const Clicker2GamePage = lazy(() => import("./clicker2/Clicker2GamePage"));
const Clicker2CatalogAdminPage = lazy(
  () => import("./clicker2/Clicker2CatalogAdminPage"),
);
const ClickerCatalogAdminPage = lazy(
  () => import("./clicker/ClickerCatalogAdminPage"),
);
const WhatIfLayout = lazy(() => import("./whatif/WhatIfLayout"));
const WhatIfEntryPage = lazy(() => import("./whatif/WhatIfEntryPage"));
const WhatIfAdminPage = lazy(() => import("./whatif/WhatIfAdminPage"));
const WhatIfLobbyPage = lazy(() => import("./whatif/WhatIfLobbyPage"));
const WhatIfPlayPage = lazy(() => import("./whatif/WhatIfPlayPage"));
const WhatIfHandPage = lazy(() => import("./whatif/WhatIfHandPage"));
const BlinkTwiceEntryPage = lazy(() => import("./blinktwice/BlinkTwiceEntryPage"));
const BlinkTwiceLobbyPage = lazy(() => import("./blinktwice/BlinkTwiceLobbyPage"));
const BlinkTwicePlayPage = lazy(() => import("./blinktwice/BlinkTwicePlayPage"));
const BlinkTwiceAdminPage = lazy(() => import("./blinktwice/BlinkTwiceAdminPage"));
const BlinkTwiceTvPage = lazy(() => import("./blinktwice/BlinkTwiceTvPage"));
const BlinkTwiceJoinPage = lazy(() => import("./blinktwice/BlinkTwiceJoinPage"));
const OnesEnoughEntryPage = lazy(() => import("./onesenough/OnesEnoughEntryPage"));
const OnesEnoughLobbyPage = lazy(() => import("./onesenough/OnesEnoughLobbyPage"));
const OnesEnoughPlayPage = lazy(() => import("./onesenough/OnesEnoughPlayPage"));
const OnesEnoughAdminPage = lazy(() => import("./onesenough/OnesEnoughAdminPage"));
const OnesEnoughTvPage = lazy(() => import("./onesenough/OnesEnoughTvPage"));
const OnesEnoughJoinPage = lazy(() => import("./onesenough/OnesEnoughJoinPage"));
const GetRankedEntryPage = lazy(() => import("./getranked/GetRankedEntryPage"));
const GetRankedLobbyPage = lazy(() => import("./getranked/GetRankedLobbyPage"));
const GetRankedPlayPage = lazy(() => import("./getranked/GetRankedPlayPage"));
const GetRankedTvPage = lazy(() => import("./getranked/GetRankedTvPage"));
const GetRankedJoinPage = lazy(() => import("./getranked/GetRankedJoinPage"));
const GetRankedAdminPage = lazy(() => import("./getranked/GetRankedAdminPage"));
const QueriesEntryPage = lazy(() => import("./queries/QueriesEntryPage"));
const QueriesLobbyPage = lazy(() => import("./queries/QueriesLobbyPage"));
const QueriesPlayPage = lazy(() => import("./queries/QueriesPlayPage"));
const QueriesSoloPage = lazy(() => import("./queries/QueriesSoloPage"));
const QueriesAdminPage = lazy(() => import("./queries/QueriesAdminPage"));
const PondhopEntryPage = lazy(() => import("./pondhop/PondhopEntryPage"));
const PondhopLobbyPage = lazy(() => import("./pondhop/PondhopLobbyPage"));
const PondhopPlayPage = lazy(() => import("./pondhop/PondhopPlayPage"));
const QffLayout = lazy(() => import("./qff/QffLayout"));
const QffLobbyPage = lazy(() => import("./qff/QffLobbyPage"));
const QffPlayersHandbookPage = lazy(
  () => import("./qff/QffPlayersHandbookPage"),
);
const QffCreatePage = lazy(() => import("./qff/QffCreatePage"));
const QffPlayPage = lazy(() => import("./qff/QffPlayPage"));
const QffDmStaffLayout = lazy(() => import("./qff/QffDmStaffLayout"));
const QffDmLobbyPage = lazy(() => import("./qff/QffDmLobbyPage"));
const QffDmPage = lazy(() => import("./qff/QffDmPage"));
const QffDmItemsPage = lazy(() => import("./qff/QffDmItemsPage"));
const QffDmMonstersPage = lazy(() => import("./qff/QffDmMonstersPage"));
const QffDmClassesPage = lazy(() => import("./qff/QffDmClassesPage"));
const QffDmInteractablesPage = lazy(
  () => import("./qff/QffDmInteractablesPage"),
);
const QffDmNpcsPage = lazy(() => import("./qff/QffDmNpcsPage"));
const QffDmQuestsPage = lazy(() => import("./qff/QffDmQuestsPage"));
const QffDmIneffectiveInputsPage = lazy(
  () => import("./qff/QffDmIneffectiveInputsPage"),
);
const QffDmShopPage = lazy(() => import("./qff/QffDmShopPage"));
const QffDmCombatSimPage = lazy(() => import("./qff/QffDmCombatSimPage"));
const MealLayout = lazy(() => import("./meal/MealLayout"));
const MealHomePage = lazy(() => import("./meal/MealHomePage"));
const MealMealsPage = lazy(() => import("./meal/MealMealsPage"));
const MealMealDetailPage = lazy(() => import("./meal/MealMealDetailPage"));
const MealPlanPage = lazy(() => import("./meal/MealPlanPage"));
const MealWeekEditPage = lazy(() => import("./meal/MealWeekEditPage"));
const MealPlanSlotDetailPage = lazy(() => import("./meal/MealPlanSlotDetailPage"));
const MealInstanceDetailPage = lazy(
  () => import("./meal/MealInstanceDetailPage"),
);
const MealPantryInventoryPage = lazy(() => import("./meal/MealPantryInventoryPage"));
const HarborLobbyPage = lazy(() => import("./harbor/HarborLobbyPage"));
const HarborRoute = lazy(() => import("./harbor/HarborRoute"));
const HarborStaffLayout = lazy(
  () => import("./harbor/staff/HarborStaffLayout"),
);
const HarborStaffLobbyPage = lazy(
  () => import("./harbor/staff/HarborStaffLobbyPage"),
);
const HarborStaffDefPage = lazy(
  () => import("./harbor/staff/HarborStaffDefPage"),
);
const HarborStaffPlaytestPage = lazy(
  () => import("./harbor/staff/HarborStaffPlaytestPage"),
);
const HarborStaffStagesPage = lazy(
  () => import("./harbor/staff/HarborStaffStagesPage"),
);
const CalendarPage = lazy(() => import("./calendar/CalendarPage"));
const CalendarDayPage = lazy(() => import("./calendar/CalendarDayPage"));
const PondsteadHubLayout = lazy(() => import("./pondstead/PondsteadHubLayout"));
const PondsteadWelcomePage = lazy(() => import("./pondstead/PondsteadWelcomePage"));
const PondsteadCampaignsListPage = lazy(
  () => import("./pondstead/PondsteadCampaignsListPage"),
);
const PondsteadCampaignLobbyPage = lazy(
  () => import("./pondstead/PondsteadCampaignLobbyPage"),
);
const PondsteadMapPage = lazy(() => import("./pondstead/PondsteadMapPage"));
const EstatesPage = lazy(() => import("./estates/EstatesPage"));
const EstatesPlayPage = lazy(() => import("./estates/EstatesPlayPage"));
const SquallsLobbyPage = lazy(() => import("./squalls/SquallsLobbyPage"));
const SquallsPlayPage = lazy(() => import("./squalls/SquallsPlayPage"));
const SquallsDmPage = lazy(() => import("./squalls/dm/SquallsDmPage"));

/** Runs only after Suspense resolves — lazy chunk loaded successfully; reset stale-deploy reload guard. */
function LazyRouteLoadedProbe() {
  useEffect(() => {
    try {
      sessionStorage.removeItem(STALE_CHUNK_RELOAD_KEY);
    } catch {
      /* ignore */
    }
  }, []);
  return null;
}

function lazyRouteElement(element: ReactNode): ReactNode {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <>
        <LazyRouteLoadedProbe />
        {element}
      </>
    </Suspense>
  );
}

function RequireAuthenticatedRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useAppSession();
  if (isLoading) {
    return <RouteLoadingFallback />;
  }
  if (!isAuthenticated) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

function authedRouteElement(element: ReactNode): ReactNode {
  return <RequireAuthenticatedRoute>{element}</RequireAuthenticatedRoute>;
}

function OnboardingIndexRedirect() {
  const { isLoading, sessionUser } = useAppSession();
  if (isLoading) {
    return <RouteLoadingFallback />;
  }
  return <Navigate to={resolveOnboardingPath(sessionUser?.profile)} replace />;
}

const createAppRouter = isSentryEnabled()
  ? Sentry.wrapCreateBrowserRouterV7(createBrowserRouter)
  : createBrowserRouter;

export const router = createAppRouter([
  {
    path: "/",
    element: <AppLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        index: true,
        element: <App />,
      },
      {
        path: "explore",
        element: authedRouteElement(<ExplorePage />),
      },
      {
        path: "games",
        element: <Navigate to="/" replace />,
      },
      {
        path: "squalls",
        element: authedRouteElement(lazyRouteElement(<SquallsLobbyPage />)),
      },
      {
        path: "squalls/play",
        element: authedRouteElement(lazyRouteElement(<SquallsPlayPage />)),
      },
      {
        path: "squalls/dm",
        element: authedRouteElement(lazyRouteElement(<SquallsDmPage />)),
      },
      {
        path: "activity",
        element: authedRouteElement(lazyRouteElement(<ActivityCenterPage />)),
      },
      {
        path: "harbor",
        element: authedRouteElement(lazyRouteElement(<HarborLobbyPage />)),
      },
      {
        path: "harbor/play",
        element: authedRouteElement(lazyRouteElement(<HarborRoute />)),
      },
      {
        path: "harbor/play/:gameId",
        element: <Navigate to="/harbor/play" replace />,
      },
      {
        path: "harbor/age10",
        element: <Navigate to="/harbor?stage=12" replace />,
      },
      {
        path: "harbor/staff",
        element: authedRouteElement(lazyRouteElement(<HarborStaffLayout />)),
        children: [
          { index: true, element: lazyRouteElement(<HarborStaffLobbyPage />) },
          {
            path: "ships",
            element: lazyRouteElement(
              <HarborStaffDefPage defType="ships" title="Ships" />,
            ),
          },
          {
            path: "buildings",
            element: lazyRouteElement(
              <HarborStaffDefPage defType="buildings" title="Buildings" />,
            ),
          },
          {
            path: "operations",
            element: lazyRouteElement(
              <HarborStaffDefPage defType="operations" title="Operations" />,
            ),
          },
          {
            path: "arrivals",
            element: lazyRouteElement(
              <HarborStaffDefPage defType="arrivals" title="Arrivals" />,
            ),
          },
          {
            path: "events",
            element: lazyRouteElement(
              <HarborStaffDefPage defType="events" title="Events" />,
            ),
          },
          {
            path: "consequences",
            element: lazyRouteElement(
              <HarborStaffDefPage defType="consequences" title="Consequences" />,
            ),
          },
          {
            path: "policies",
            element: lazyRouteElement(
              <HarborStaffDefPage defType="policies" title="Policies" />,
            ),
          },
          {
            path: "doctrines",
            element: lazyRouteElement(
              <HarborStaffDefPage defType="doctrines" title="Doctrines" />,
            ),
          },
          {
            path: "ship_upgrades",
            element: lazyRouteElement(
              <HarborStaffDefPage
                defType="ship_upgrades"
                title="Ship upgrades"
              />,
            ),
          },
          {
            path: "stages",
            element: lazyRouteElement(<HarborStaffStagesPage />),
          },
          {
            path: "playtest",
            element: lazyRouteElement(<HarborStaffPlaytestPage />),
          },
        ],
      },
      {
        path: "about",
        element: <AboutPage />,
      },
      {
        path: "about/privacy",
        element: <AboutPrivacyPage />,
      },
      {
        path: "about/terms",
        element: <AboutTermsPage />,
      },
      {
        path: "profile",
        element: authedRouteElement(<ProfilePage />),
      },
      {
        path: "achievements",
        element: authedRouteElement(lazyRouteElement(<HallOfFamePage />)),
      },
      {
        path: "onboarding",
        element: authedRouteElement(<OnboardingIndexRedirect />),
      },
      {
        path: "onboarding/:step",
        element: authedRouteElement(<OnboardingPage />),
      },
      {
        path: "staff",
        element: authedRouteElement(<StaffRoute />),
        children: [
          { index: true, element: <StaffPage /> },
          {
            path: "zodiac",
            element: lazyRouteElement(<StaffZodiacPage />),
          },
        ],
      },
      {
        path: "quotes",
        element: authedRouteElement(lazyRouteElement(<QuotesFeedPage />)),
      },
      {
        path: "recommendations",
        element: authedRouteElement(lazyRouteElement(<RecommendationsLayout />)),
        children: [
          { index: true, element: lazyRouteElement(<RecommendationsHomePage />) },
          {
            path: "map",
            element: <Navigate to="/recommendations?group=places" replace />,
          },
          {
            path: "places",
            element: <Navigate to="/recommendations?group=places" replace />,
          },
          {
            path: "media",
            element: <Navigate to="/recommendations?group=media" replace />,
          },
          {
            path: ":categorySlug/new",
            element: lazyRouteElement(<RecommendationsAddRedirect />),
          },
          {
            path: ":categorySlug/:entryId/edit",
            element: lazyRouteElement(<AddReviewPage />),
          },
          {
            path: ":categorySlug/:entryId",
            element: lazyRouteElement(<EntryDetailPage />),
          },
          {
            path: ":categorySlug",
            element: lazyRouteElement(<RecommendationsCategoryPage />),
          },
        ],
      },
      {
        path: "goals",
        element: authedRouteElement(lazyRouteElement(<GoalsPage />)),
      },
      {
        path: "books",
        element: authedRouteElement(lazyRouteElement(<BooksPage />)),
      },
      {
        path: "scorenado",
        element: authedRouteElement(lazyRouteElement(<ScorenadoLayout />)),
        children: [
          { index: true, element: lazyRouteElement(<ScorenadoPlayPage />) },
          {
            path: "templates",
            element: lazyRouteElement(<ScorenadoTemplatesPage />),
          },
          {
            path: "templates/new",
            element: lazyRouteElement(
              <Navigate to="/scorenado/templates?new=1" replace />,
            ),
          },
          {
            path: "templates/:templateId/edit",
            element: lazyRouteElement(<ScorenadoTemplateEditRedirect />),
          },
          {
            path: "history",
            element: lazyRouteElement(<ScorenadoHistoryPage />),
          },
          {
            path: "game/:gameId",
            element: lazyRouteElement(<ScorenadoScoreboardPage />),
          },
        ],
      },
      {
        path: "zodiac",
        element: authedRouteElement(lazyRouteElement(<ZodiacPage />)),
      },
      {
        path: "zodiac/staff",
        element: authedRouteElement(<Navigate to="/staff/zodiac" replace />),
      },
      {
        path: "closet",
        element: authedRouteElement(lazyRouteElement(<ClosetPage />)),
      },
      {
        path: "people",
        element: authedRouteElement(lazyRouteElement(<PeoplePage />)),
      },
      {
        path: "calendar",
        element: authedRouteElement(<Outlet />),
        children: [
          { index: true, element: lazyRouteElement(<CalendarPage />) },
          {
            path: "day/:date",
            element: lazyRouteElement(<CalendarDayPage />),
          },
        ],
      },
      {
        path: "pondstead",
        element: authedRouteElement(<Outlet />),
        children: [
          {
            element: lazyRouteElement(<PondsteadHubLayout />),
            children: [
              { index: true, element: lazyRouteElement(<PondsteadWelcomePage />) },
              {
                path: "campaigns",
                element: lazyRouteElement(<PondsteadCampaignsListPage />),
              },
              {
                path: "campaign/:campaignId",
                element: lazyRouteElement(<PondsteadCampaignLobbyPage />),
              },
            ],
          },
          {
            path: "play/:campaignId?",
            element: lazyRouteElement(<PondsteadMapPage />),
          },
        ],
      },
      {
        path: "estates",
        element: authedRouteElement(lazyRouteElement(<EstatesPage />)),
      },
      {
        path: "estates/play/:gameId",
        element: authedRouteElement(lazyRouteElement(<EstatesPlayPage />)),
      },
      {
        path: "closet/items/:itemId",
        element: authedRouteElement(lazyRouteElement(<ClosetItemDetailPage />)),
      },
      {
        path: "songaday",
        element: authedRouteElement(lazyRouteElement(<SongadayLayout />)),
        children: [
          {
            index: true,
            element: lazyRouteElement(<SongadayPage />),
          },
          {
            path: "archive",
            element: lazyRouteElement(<SongadayArchivePage />),
          },
          {
            path: "month/:year/:month",
            element: lazyRouteElement(<SongadayMonthPlayerPage />),
          },
          {
            path: "entries/:entryId",
            element: lazyRouteElement(<SongadayEntryDetailPage />),
          },
        ],
      },
      {
        path: "meal",
        element: authedRouteElement(lazyRouteElement(<MealLayout />)),
        children: [
          {
            index: true,
            element: <Navigate to="/meal/plan" replace />,
          },
          {
            path: "recipes",
            element: <Navigate to="/meal/meals" replace />,
          },
          {
            path: "today",
            element: <Navigate to="/meal/plan" replace />,
          },
          {
            path: "templates",
            element: <Navigate to="/meal/plan" replace />,
          },
          {
            path: "weeks",
            element: <Navigate to="/meal/plan" replace />,
          },
          {
            path: "weeks/:id",
            element: <LegacyRedirectPlansWeekDetail />,
          },
          {
            path: "templates/:id",
            element: <Navigate to="/meal/plan" replace />,
          },
          {
            path: "plan",
            children: [
              { index: true, element: lazyRouteElement(<MealPlanPage />) },
              { path: "overview", element: <Navigate to="/meal/plan" replace /> },
              { path: "slot", element: lazyRouteElement(<MealPlanSlotDetailPage />) },
              { path: "plans", element: <Navigate to="/meal/plan" replace /> },
              {
                path: "plans/new",
                element: lazyRouteElement(<MealWeekEditPage />),
              },
              {
                path: "plans/:id",
                element: lazyRouteElement(<MealInstanceDetailPage />),
              },
            ],
          },
          {
            path: "meals",
            children: [
              { index: true, element: lazyRouteElement(<MealMealsPage />) },
              {
                path: ":id",
                element: lazyRouteElement(<MealMealDetailPage />),
              },
            ],
          },
          { path: "shared", element: <Navigate to="/meal/meals" replace /> },
          {
            path: "plans/:tab",
            element: <Navigate to="/meal/plan" replace />,
          },
          {
            path: "plans/today",
            element: <Navigate to="/meal/plan" replace />,
          },
          {
            path: "plans/weeks",
            element: <Navigate to="/meal/plan" replace />,
          },
          {
            path: "plans/templates",
            element: <Navigate to="/meal/plan" replace />,
          },
          {
            path: "plans/weeks/:id",
            element: <LegacyRedirectPlansWeekDetail />,
          },
          {
            path: "plans/templates/:id",
            element: <Navigate to="/meal/plan" replace />,
          },
          {
            path: "plan/shared",
            element: <Navigate to="/meal/meals" replace />,
          },
          {
            path: "plan/meals",
            element: <Navigate to="/meal/meals" replace />,
          },
          {
            path: "plan/meals/:id",
            element: lazyRouteElement(<MealMealDetailPage />),
          },
          {
            path: "menu/meals",
            element: <Navigate to="/meal/meals" replace />,
          },
          {
            path: "menu/meals/:id",
            element: lazyRouteElement(<MealMealDetailPage />),
          },
          {
            path: "grocery",
            element: <Navigate to="/meal/pantry/inventory" replace />,
          },
          {
            path: "pantry",
            children: [
              { index: true, element: <Navigate to="/meal/pantry/inventory" replace /> },
              { path: "inventory", element: lazyRouteElement(<MealPantryInventoryPage />) },
              {
                path: "recommendations",
                element: <Navigate to="/meal/pantry/inventory" replace />,
              },
              { path: "ready", element: <Navigate to="/meal/meals" replace /> },
              { path: "almost", element: <Navigate to="/meal/meals" replace /> },
            ],
          },
          {
            path: "settings",
            children: [
              { index: true, element: lazyRouteElement(<MealHomePage />) },
            ],
          },
        ],
      },
      {
        path: "clicker",
        element: authedRouteElement(lazyRouteElement(<ClickerLayout />)),
        children: [
          { index: true, element: lazyRouteElement(<ClickerLobbyPage />) },
          { path: "play", element: lazyRouteElement(<ClickerGamePage />) },
          { path: "2", element: lazyRouteElement(<Clicker2GamePage />) },
          {
            path: "dev/catalog",
            element: lazyRouteElement(<ClickerCatalogAdminPage />),
          },
          {
            path: "dev/redux-catalog",
            element: lazyRouteElement(<Clicker2CatalogAdminPage />),
          },
        ],
      },
      {
        path: "whatif",
        element: lazyRouteElement(<WhatIfLayout />),
        children: [
          { index: true, element: lazyRouteElement(<WhatIfEntryPage />) },
          { path: "admin", element: lazyRouteElement(<WhatIfAdminPage />) },
          {
            path: "lobby/:code",
            element: lazyRouteElement(<WhatIfLobbyPage />),
          },
          { path: "play/:code", element: lazyRouteElement(<WhatIfPlayPage />) },
          { path: "hand/:code", element: lazyRouteElement(<WhatIfHandPage />) },
        ],
      },
      {
        path: "blinktwice",
        children: [
          { index: true, element: lazyRouteElement(<BlinkTwiceEntryPage />) },
          { path: "admin", element: lazyRouteElement(<BlinkTwiceAdminPage />) },
          { path: "lobby/:code", element: lazyRouteElement(<BlinkTwiceLobbyPage />) },
          { path: "play/:code", element: lazyRouteElement(<BlinkTwicePlayPage />) },
          { path: "tv/:code", element: lazyRouteElement(<BlinkTwiceTvPage />) },
          { path: "join/:code", element: lazyRouteElement(<BlinkTwiceJoinPage />) },
        ],
      },
      {
        path: "onesenough",
        children: [
          { index: true, element: lazyRouteElement(<OnesEnoughEntryPage />) },
          { path: "admin", element: lazyRouteElement(<OnesEnoughAdminPage />) },
          { path: "lobby/:code", element: lazyRouteElement(<OnesEnoughLobbyPage />) },
          { path: "play/:code", element: lazyRouteElement(<OnesEnoughPlayPage />) },
          { path: "tv/:code", element: lazyRouteElement(<OnesEnoughTvPage />) },
          { path: "join/:code", element: lazyRouteElement(<OnesEnoughJoinPage />) },
        ],
      },
      {
        path: "getranked",
        children: [
          { index: true, element: lazyRouteElement(<GetRankedEntryPage />) },
          { path: "admin", element: lazyRouteElement(<GetRankedAdminPage />) },
          { path: "lobby/:code", element: lazyRouteElement(<GetRankedLobbyPage />) },
          { path: "play/:code", element: lazyRouteElement(<GetRankedPlayPage />) },
          { path: "tv/:code", element: lazyRouteElement(<GetRankedTvPage />) },
          { path: "join/:code", element: lazyRouteElement(<GetRankedJoinPage />) },
        ],
      },
      {
        path: "queries",
        children: [
          { index: true, element: lazyRouteElement(<QueriesEntryPage />) },
          { path: "admin", element: lazyRouteElement(<QueriesAdminPage />) },
          { path: "solo", element: lazyRouteElement(<QueriesSoloPage />) },
          { path: "lobby/:code", element: lazyRouteElement(<QueriesLobbyPage />) },
          { path: "play/:code", element: lazyRouteElement(<QueriesPlayPage />) },
        ],
      },
      {
        path: "pondhop",
        children: [
          { index: true, element: lazyRouteElement(<PondhopEntryPage />) },
          { path: "lobby/:code", element: lazyRouteElement(<PondhopLobbyPage />) },
          { path: "play/:code", element: lazyRouteElement(<PondhopPlayPage />) },
        ],
      },
      {
        path: "create",
        element: authedRouteElement(<Navigate to="/qff/create" replace />),
      },
      {
        path: "qff",
        element: authedRouteElement(lazyRouteElement(<QffLayout />)),
        children: [
          { index: true, element: lazyRouteElement(<QffLobbyPage />) },
          {
            path: "handbook",
            element: lazyRouteElement(<QffPlayersHandbookPage />),
          },
          { path: "create", element: lazyRouteElement(<QffCreatePage />) },
          { path: "play", element: lazyRouteElement(<QffPlayPage />) },
          {
            path: "dm",
            element: lazyRouteElement(<QffDmStaffLayout />),
            children: [
              { index: true, element: lazyRouteElement(<QffDmLobbyPage />) },
              { path: "world", element: lazyRouteElement(<QffDmPage />) },
              { path: "items", element: lazyRouteElement(<QffDmItemsPage />) },
              {
                path: "monsters",
                element: lazyRouteElement(<QffDmMonstersPage />),
              },
              {
                path: "classes",
                element: lazyRouteElement(<QffDmClassesPage />),
              },
              {
                path: "quests",
                element: lazyRouteElement(<QffDmQuestsPage />),
              },
              { path: "npcs", element: lazyRouteElement(<QffDmNpcsPage />) },
              {
                path: "interactables",
                element: lazyRouteElement(<QffDmInteractablesPage />),
              },
              {
                path: "ineffective-inputs",
                element: lazyRouteElement(<QffDmIneffectiveInputsPage />),
              },
              { path: "shops", element: lazyRouteElement(<QffDmShopPage />) },
              {
                path: "combat-sim",
                element: lazyRouteElement(<QffDmCombatSimPage />),
              },
            ],
          },
        ],
      },
      {
        path: "quotes/public",
        element: <Navigate to="/quotes" replace />,
      },
      {
        path: "friend/:userId",
        element: <FriendProfilePage />,
      },
      {
        path: "friends",
        element: authedRouteElement(<Navigate to="/profile?tab=friends" replace />),
      },
      {
        path: "users/:email/public-quotes",
        element: <FriendProfilePage />,
      },
      {
        path: "*",
        element: <NotFoundPage />,
      },
    ],
  },
]);
