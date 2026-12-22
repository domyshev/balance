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
type CatalogFilter = { query?: string; scope?: CatalogScope }
type WeighInFilter = { source?: WeighIn['source'] }
type ActivityFilter = { type: string }

const journalPageSize = 20

const journalPaging = {
  initialPageParam: 0,
  getNextPageParam: (last: { items: unknown[] }, _pages: unknown[], offset: number) =>
    last.items.length > journalPageSize ? offset + journalPageSize : undefined,
}

function journalWindow(offset: number) {
  return { limit: journalPageSize + 1, offset }
}

export function journalItems<T>(pages: { items: T[] }[]) {
  return pages.flatMap(({ items }) => items.slice(0, journalPageSize))
}

function journalURL(path: string, { limit, offset = 0 }: JournalPage, query?: string) {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) })
  if (query) params.set('q', query)
  return `${path}?${params}`
}

function catalogURL(page: JournalPage & CatalogFilter) {
  return journalURL('/v1/food-catalog', page, page.query) + (page.scope && page.scope !== 'all' ? `&scope=${page.scope}` : '')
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
    getActivities: builder.infiniteQuery<ActivityPage, ActivityFilter, string>({
      infiniteQueryOptions: {
        initialPageParam: '',
        getNextPageParam: (page) => page.nextCursor || undefined,
      },
      query: ({ queryArg: { type }, pageParam: cursor }) => {
        const search = new URLSearchParams({ limit: '20' })
        if (type && type !== 'all') search.set('type', type)
        if (cursor) search.set('cursor', cursor)
        return { url: `/v1/activities?${search.toString()}` }
      },
      providesTags: ['Activities'],
    }),
    getActivityStatistics: builder.query<{ items: Schemas['ActivityStatisticsBucket'][] }, ActivityFilter & {
      interval: 'day' | 'week' | 'month'
      timeZone: string
    }>({
      query: ({ type, interval, timeZone }) => {
        const search = new URLSearchParams({ interval, timeZone })
        if (type !== 'all') search.set('type', type)
        return { url: `/v1/activities/statistics?${search}` }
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
    getFoodPauses: builder.infiniteQuery<Schemas['FoodPauseList'], void, number>({
      infiniteQueryOptions: journalPaging,
      query: ({ pageParam }) => ({ url: journalURL('/v1/food-pauses', journalWindow(pageParam)) }),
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
    getMeals: builder.infiniteQuery<Schemas['MealList'], void, number>({
      infiniteQueryOptions: journalPaging,
      query: ({ pageParam }) => ({ url: journalURL('/v1/meals', journalWindow(pageParam)) }),
      providesTags: ['Meals'],
    }),
    createMeal: builder.mutation<Meal, Schemas['MealInput']>({
      query: (body) => ({ url: '/v1/meals', method: 'POST', body }),
      invalidatesTags: (_result, error) => error ? [] : ['Meals'],
    }),
    getWeighIns: builder.infiniteQuery<Schemas['WeighInList'], WeighInFilter, number>({
      infiniteQueryOptions: journalPaging,
      query: ({ pageParam, queryArg: { source } }) => ({
        url: journalURL('/v1/weigh-ins', journalWindow(pageParam)) + (source ? `&source=${source}` : ''),
      }),
      providesTags: ['WeighIns'],
    }),
    getWeighInStatistics: builder.query<{ items: Schemas['WeighInStatisticsBucket'][] }, WeighInFilter & {
      interval: 'day' | 'week' | 'month'
      timeZone: string
    }>({
      query: ({ source, interval, timeZone }) => {
        const search = new URLSearchParams({ interval, timeZone })
        if (source) search.set('source', source)
        return { url: `/v1/weigh-ins/statistics?${search}` }
      },
      providesTags: ['WeighIns'],
    }),
    createWeighIn: builder.mutation<WeighIn, Schemas['WeighInInput']>({
      query: (body) => ({ url: '/v1/weigh-ins', method: 'POST', body }),
      invalidatesTags: (_result, error) => error ? [] : ['WeighIns'],
    }),
    deleteWeighIn: builder.mutation<void, string>({
      query: (id) => ({ url: `/v1/weigh-ins/${encodeURIComponent(id)}`, method: 'DELETE' }),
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
    getFoodCatalog: builder.query<Schemas['FoodCatalogList'], JournalPage & CatalogFilter>({
      query: (page) => ({ url: catalogURL(page) }),
      providesTags: ['FoodCatalog'],
    }),
    browseFoodCatalog: builder.infiniteQuery<Schemas['FoodCatalogList'], CatalogFilter, number>({
      infiniteQueryOptions: journalPaging,
      query: ({ pageParam, queryArg }) => ({ url: catalogURL({ ...journalWindow(pageParam), ...queryArg }) }),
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
  useGetFoodPausesInfiniteQuery,
  useGetMealsInfiniteQuery,
  useGetFoodCatalogQuery,
  useSaveCatalogDetailsMutation,
  useSaveManualMeasurementMutation,
  useGetFoodPhotoQuery,
  useSaveFoodPhotoMutation,
  useGetWeighInsInfiniteQuery,
  useCreateWeighInMutation,
  useSaveWeighInCommentMutation,
  useConnectGarminMutation,
  useGetActivityQuery,
  useGetActivityFieldSettingsQuery,
  useGetActivitiesInfiniteQuery,
  useGetGarminConnectionQuery,
  useGetMeQuery,
  useGetSyncRunQuery,
  useGetActivityStatisticsQuery,
  useGetWeighInStatisticsQuery,
  useDeleteWeighInMutation,
  useBrowseFoodCatalogInfiniteQuery,
  useLogoutMutation,
  useRequestCodeMutation,
  useSaveActivityFieldSettingMutation,
  useStartSyncMutation,
  useVerifyCodeMutation,
  useVerifyGarminMfaMutation,
} = healthApi
