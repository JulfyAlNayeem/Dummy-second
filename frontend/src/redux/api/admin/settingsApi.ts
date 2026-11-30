// @ts-nocheck
import { BASE_URL } from "@/utils/baseUrls"
import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react"
import { prepareAuthHeaders } from "@/utils/authHeaders";

/**
 * Settings API slice for admin settings management
 */
export const settingsApi = createApi({
  reducerPath: "settingsApi",
  baseQuery: fetchBaseQuery({
    baseUrl: `${BASE_URL}admin`,
    credentials: "include",
    prepareHeaders: prepareAuthHeaders,
  }),
  tagTypes: ["AdminSettings", "PublicSettings"],
  endpoints: (builder) => ({
    getPublicAdminSettings: builder.query({
      query: () => "/public-settings",
      providesTags: ["PublicSettings"],
    }),

    // Get Admin Settings
    getAdminSettings: builder.query({
      query: () => "/settings",
      providesTags: ["AdminSettings"],
    }),

    // Update Admin Settings
    updateAdminSettings: builder.mutation({
      query: (settings) => ({
        url: "/settings",
        method: "PUT",
        body: settings,
      }),
      invalidatesTags: ["AdminSettings", "PublicSettings"],
      // Optimistic update
      async onQueryStarted(patch, { dispatch, queryFulfilled }) {
        const patchResult = dispatch(
          settingsApi.util.updateQueryData("getAdminSettings", undefined, (draft) => {
            Object.assign(draft, patch)
          }),
        )
        try {
          await queryFulfilled
        } catch {
          patchResult.undo()
        }
      },
    }),
  }),
})

export const {
  useGetAdminSettingsQuery,
  useGetPublicAdminSettingsQuery,
  useUpdateAdminSettingsMutation,
} = settingsApi
