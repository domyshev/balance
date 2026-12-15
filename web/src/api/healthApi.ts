import type { BaseQueryFn } from '@reduxjs/toolkit/query'
import { createApi } from '@reduxjs/toolkit/query/react'

import { ApiError, apiRequest } from './client'
import type { components } from './schema'

type Schemas = components['schemas']
export type User = Schemas['User']
export type RequestCodeRequest = Schemas['RequestCodeRequest']
export type VerifyCodeRequest = Schemas['VerifyCodeRequest']
export type Activity = Schemas['Activity']
export type ActivityPage = Schemas['ActivityPage']
export type GarminConnection = Schemas['GarminConnection']
export type GarminConnectResult = Schemas['GarminConnectResult']
export type SyncRun = Schemas['SyncRun']
export type ActivityFieldSetting = Schemas['ActivityFieldSetting']
export type FoodPause = Schemas['FoodPause']
export type FoodPauseInput = Schemas['FoodPauseInput']
export type Meal = Schemas['Meal']
export type MealItemInput = Schemas['MealItemInput']
export type FoodCatalogItem = Schemas['FoodCatalogItem']
export type CatalogScope = 'all' | 'shared' | 'mine'
export type FoodPortion = Schemas['FoodPortion']
export type CatalogDetails = Schemas['CatalogDetails']
export type WeighIn = Schemas['WeighIn']

type JournalPage = { limit: number; offset?: number }

function journalURL(path: string, { limit, offset = 0 }: JournalPage, query?: string) {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) })
  if (query) params.set('q', query)
  return `${path}?${params}`
}

type QueryArgs = {
  url: string
  method?: string
  body?: unknown
}

type QueryError = {
  status: number
  data: { code: string; message: string }
}

const baseQuery: BaseQueryFn<QueryArgs, unknown, QueryError> = async ({ url, method, body }) => {
  try {
    const data = await apiRequest<unknown>(url, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { data }
  } catch (error) {
    if (error instanceof ApiError) {
      return {
        error: {
          status: error.status,
          data: { code: error.code, message: error.message },
        },
      }
    }
    return {
      error: {
        status: 0,
        data: { code: 'network_error', message: 'Unable to reach the server.' },
      },
    }
  }
}

export const healthApi = createApi({
  reducerPath: 'healthApi',
  baseQuery,
  tagTypes: ['Session', 'Activities', 'Garmin', 'Sync', 'ActivityFieldSettings', 'Meals', 'FoodPauses', 'WeighIns', 'FoodCatalog', 'FoodPhotos'],
  endpoints: (builder) => ({
    getMe: builder.query<User, void>({
      query: () => ({ url: '/v1/me' }),
      providesTags: ['Session'],
    }),
    requestCode: builder.mutation<Schemas['Status'], RequestCodeRequest>({
      query: (body) => ({ url: '/v1/auth/request-code', method: 'POST', body }),
    }),
    verifyCode: builder.mutation<User, VerifyCodeRequest>({
      query: (body) => ({ url: '/v1/auth/verify-code', method: 'POST', body }),
    }),
    getActivities: builder.query<ActivityPage, { type?: string; cursor?: string; limit?: number }>({
      query: ({ type, cursor, limit = 20 }) => {
        const search = new URLSearchParams({ limit: String(limit) })
        if (type && type !== 'all') search.set('type', type)
        if (cursor) search.set('cursor', cursor)
        return { url: `/v1/activities?${search.toString()}` }
      },
      providesTags: ['Activities'],
    }),
    getActivity: builder.query<Activity, string>({
      query: (id) => ({ url: `/v1/activities/${encodeURIComponent(id)}` }),
      providesTags: ['Activities'],
    }),
    getActivityFieldSettings: builder.query<ActivityFieldSetting[], void>({
      query: () => ({ url: '/v1/activity-field-settings' }),
      transformResponse: (response: { items: ActivityFieldSetting[] }) => response.items,
      providesTags: ['ActivityFieldSettings'],
    }),
    saveActivityFieldSetting: builder.mutation<ActivityFieldSetting, ActivityFieldSetting>({
      query: (body) => ({ url: '/v1/activity-field-settings', method: 'POST', body }),
      async onQueryStarted(setting, { dispatch, queryFulfilled }) {
        const update = dispatch(healthApi.util.updateQueryData('getActivityFieldSettings', undefined, (items) => {
          const index = items.findIndex((item) => item.type === setting.type && item.view === setting.view)
          if (index < 0) items.push(setting)
          else items[index] = setting
        }))
        try {
          await queryFulfilled
        } catch {
          update.undo()
        }
      },
      invalidatesTags: (_result, error) => error ? [] : ['ActivityFieldSettings'],
    }),
    getFoodPauses: builder.query<Schemas['FoodPauseList'], JournalPage>({
      query: (page) => ({ url: journalURL('/v1/food-pauses', page) }),
      providesTags: ['FoodPauses'],
    }),
    createFoodPause: builder.mutation<FoodPause, FoodPauseInput>({
      query: (body) => ({ url: '/v1/food-pauses', method: 'POST', body }),
      invalidatesTags: (_result, error) => error ? [] : ['FoodPauses'],
    }),
    finishFoodPause: builder.mutation<FoodPause, { id: string; input: Schemas['CompletedFoodPauseInput'] }>({
      query: ({ id, input }) => ({ url: `/v1/food-pauses/${encodeURIComponent(id)}`, method: 'PUT', body: input }),
      invalidatesTags: (_result, error) => error ? [] : ['FoodPauses'],
    }),
    getMeals: builder.query<Schemas['MealList'], JournalPage>({
      query: (page) => ({ url: journalURL('/v1/meals', page) }),
      providesTags: ['Meals'],
    }),
    createMeal: builder.mutation<Meal, Schemas['MealInput']>({
      query: (body) => ({ url: '/v1/meals', method: 'POST', body }),
      invalidatesTags: (_result, error) => error ? [] : ['Meals'],
    }),
    getWeighIns: builder.query<Schemas['WeighInList'], JournalPage & { source?: WeighIn['source'] }>({
      query: (page) => ({ url: journalURL('/v1/weigh-ins', page) + (page.source ? `&source=${page.source}` : '') }),
      providesTags: ['WeighIns'],
    }),
    createWeighIn: builder.mutation<WeighIn, Schemas['WeighInInput']>({
      query: (body) => ({ url: '/v1/weigh-ins', method: 'POST', body }),
      invalidatesTags: (_result, error) => error ? [] : ['WeighIns'],
    }),
    saveWeighInComment: builder.mutation<WeighIn, Schemas['WeighInCommentInput'] & { id: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/weigh-ins/${encodeURIComponent(id)}/comment`, method: 'PUT', body }),
      invalidatesTags: (_result, error) => error ? [] : ['WeighIns'],
    }),
    saveManualMeasurement: builder.mutation<WeighIn, Schemas['ManualMeasurement'] & { id: string }>({
      query: ({ id, ...body }) => ({ url: `/v1/weigh-ins/${encodeURIComponent(id)}/measurement`, method: 'PUT', body }),
      invalidatesTags: (_result, error) => error ? [] : ['WeighIns'],
    }),
    saveCatalogDetails: builder.mutation<void, { id: string; details: CatalogDetails }>({
      query: ({ id, details }) => ({ url: `/v1/food-catalog/${encodeURIComponent(id)}/details`, method: 'PUT', body: details }),
      invalidatesTags: (_result, error) => error ? [] : ['FoodCatalog'],
    }),
    getFoodCatalog: builder.query<Schemas['FoodCatalogList'], JournalPage & { query?: string; scope?: CatalogScope }>({
      query: (page) => ({
        url: journalURL('/v1/food-catalog', page, page.query) + (page.scope && page.scope !== 'all' ? `&scope=${page.scope}` : ''),
      }),
      providesTags: ['FoodCatalog'],
    }),
    getFoodPhoto: builder.query<Schemas['FoodPhoto'], string>({
      query: (url) => ({ url }),
      providesTags: (_result, _error, id) => [{ type: 'FoodPhotos', id }],
      keepUnusedDataFor: 10,
    }),
    saveFoodPhoto: builder.mutation<void, { path: string; photos: string[] }>({
      query: ({ path, photos: [data, ...additional] }) => ({ url: path, method: data ? 'PUT' : 'DELETE', body: data ? { data, additional } : undefined }),
      invalidatesTags: (_result, error, { path }) => error ? [] : ['FoodCatalog', 'Meals', { type: 'FoodPhotos', id: path }],
    }),
    getGarminConnection: builder.query<GarminConnection, void>({
      query: () => ({ url: '/v1/integrations/garmin' }),
      providesTags: ['Garmin'],
    }),
    connectGarmin: builder.mutation<GarminConnectResult, Schemas['GarminConnectRequest']>({
      query: (body) => ({ url: '/v1/integrations/garmin/connect', method: 'POST', body }),
      invalidatesTags: (_result, error) => error ? [] : ['Garmin'],
    }),
    verifyGarminMfa: builder.mutation<GarminConnectResult, { challengeId: string; code: string }>({
      query: ({ challengeId, code }) => ({
        url: `/v1/integrations/garmin/challenges/${encodeURIComponent(challengeId)}/verify`,
        method: 'POST',
        body: { code },
      }),
      invalidatesTags: (_result, error) => error ? [] : ['Garmin'],
    }),
    startSync: builder.mutation<Schemas['SyncStart'], { mode: 'recent' | 'full_history' }>({
      query: (body) => ({ url: '/v1/sync-runs', method: 'POST', body }),
      invalidatesTags: ['Garmin'],
    }),
    getSyncRun: builder.query<SyncRun, string>({
      query: (id) => ({ url: `/v1/sync-runs/${encodeURIComponent(id)}` }),
      providesTags: ['Sync'],
    }),
    logout: builder.mutation<void, void>({
      query: () => ({ url: '/v1/auth/logout', method: 'POST' }),
    }),
  }),
})

export const {
  useCreateFoodPauseMutation,
  useFinishFoodPauseMutation,
  useCreateMealMutation,
  useGetFoodPausesQuery,
  useGetMealsQuery,
  useGetFoodCatalogQuery,
  useSaveCatalogDetailsMutation,
  useSaveManualMeasurementMutation,
  useGetFoodPhotoQuery,
  useSaveFoodPhotoMutation,
  useGetWeighInsQuery,
  useCreateWeighInMutation,
  useSaveWeighInCommentMutation,
  useConnectGarminMutation,
  useGetActivityQuery,
  useGetActivityFieldSettingsQuery,
  useGetActivitiesQuery,
  useGetGarminConnectionQuery,
  useGetMeQuery,
  useGetSyncRunQuery,
  useLazyGetActivitiesQuery,
  useLogoutMutation,
  useRequestCodeMutation,
  useSaveActivityFieldSettingMutation,
  useStartSyncMutation,
  useVerifyCodeMutation,
  useVerifyGarminMfaMutation,
} = healthApi
