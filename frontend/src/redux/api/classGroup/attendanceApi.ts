// @ts-nocheck
import { BASE_URL } from "@/utils/baseUrls";
import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import { prepareAuthHeaders } from "@/utils/authHeaders";

const baseQuery = fetchBaseQuery({
  baseUrl: `${BASE_URL}class-group/attendance`,
  credentials: "include",
  prepareHeaders: prepareAuthHeaders,
});

export const attendanceApi = createApi({
  reducerPath: "attendanceApi",
  baseQuery,
  tagTypes: ["Attendance", "Session", "User", "Members"],

  endpoints: (builder) => ({
    // Session Management
    createManualSession: builder.mutation({
      query: ({ classId, ...sessionData }) => ({
        url: `/sessions/manual/${classId}`,
        method: "POST",
        body: sessionData,
      }),
      invalidatesTags: ["Session"],
    }),

    autoGenerateSessions: builder.mutation({
      query: (classId) => ({
        url: "/sessions/auto-generate",
        method: "POST",
        body: { classId },
      }),
      invalidatesTags: ["Session"],
    }),

    deleteSession: builder.mutation({
      query: (sessionId) => ({
        url: `/sessions/${sessionId}`,
        method: "DELETE",
      }),
      invalidatesTags: ["Session", "Attendance"],
    }),

    getSessions: builder.query({
      query: (classId) => ({
        url: "/sessions",
        params: { classId },
      }),
      providesTags: (result, error, classId) => [
        { type: "Session", id: classId },
      ],
    }),

    getLastSession: builder.query({
      query: (classId) => ({
        url: "/last-session",
        params: { classId },
      }),
      providesTags: (result, error, classId) => [
        { type: "Session", id: classId },
      ],
    }),

    // Attendance Management
    getClassAttendance: builder.query({
      query: ({ classId, date, view = "daily" }) => ({
        url: `/class/${classId}`,
        params: { date, view },
      }),
      providesTags: (result, error, { classId }) => [
        { type: "Attendance", id: classId },
      ],
    }),

    getSessionAttendance: builder.query({
      query: (sessionId) => `/session/${sessionId}`,
      providesTags: (result, error, sessionId) => [
        { type: "Attendance", id: sessionId },
      ],
    }),

    getStudentAttendance: builder.query({
      query: (studentId) => `/student/${studentId}`,
      providesTags: (result, error, studentId) => [
        { type: "Attendance", id: studentId },
      ],
    }),

    markAttendance: builder.mutation({
      query: ({ sessionId, enteredAt }) => ({
        url: "/mark",
        method: "POST",
        body: { sessionId, enteredAt },
      }),
      invalidatesTags: ["Attendance"],
    }),

    editAttendance: builder.mutation({
      query: ({ recordId, data }) => ({
        url: `/edit/${recordId}`,
        method: "PUT",
        body: data,
      }),
      invalidatesTags: (result, error, { recordId }) => [
        { type: "Attendance", id: recordId },
      ],
    }),

    bulkUpdateAttendance: builder.mutation({
      query: ({ classId, ...data }) => ({
        url: `/bulk/${classId}`,
        method: "POST",
        body: data,
      }),
      invalidatesTags: ["Attendance"],
    }),

    // Analytics
    getAttendanceAnalytics: builder.query({
      query: (classId) => `/analytics/class/${classId}`,
      providesTags: (result, error, classId) => [
        { type: "Attendance", id: `${classId}-stats` },
      ],
    }),

    getGlobalAttendanceAnalytics: builder.query({
      query: () => "/analytics/global",
      providesTags: ["Attendance"],
    }),

    searchUser: builder.query({
      query: ({ query, page = 1, limit = 10 }) =>
        `/search-user?query=${encodeURIComponent(
          query
        )}&page=${page}&limit=${limit}`,
      providesTags: ["User"],
      transformResponse: (response) => ({
        users: response.users || [],
        total: response.total || 0,
        page: response.page || 1,
        totalPages: response.totalPages || 1,
      }),
    }),

    getClassMembers: builder.query({
      query: (classId) => `/members/${classId}`,
      providesTags: (result, error, classId) => [
        { type: "Members", id: classId },
      ],
    }),

    getAttendanceOverview: builder.query({
      query: (classId) => `/${classId}/attendance-overview`,
      transformResponse: (response) => ({
        attendance: response.attendance,
        analytics: response.analytics,
      }),
      providesTags: (result, error, classId) => [
        { type: "Attendance", id: `${classId}-overview` },
      ],
    }),
  }),
});

export const {
  useCreateManualSessionMutation,
  useAutoGenerateSessionsMutation,
  useDeleteSessionMutation,
  useGetSessionsQuery,
  useGetLastSessionQuery,
  useGetClassAttendanceQuery,
  useGetSessionAttendanceQuery,
  useGetStudentAttendanceQuery,
  useMarkAttendanceMutation,
  useEditAttendanceMutation,
  useBulkUpdateAttendanceMutation,
  useSearchUserQuery,
  useGetAttendanceAnalyticsQuery,
  useGetGlobalAttendanceAnalyticsQuery,
  useGetClassMembersQuery,
  useGetAttendanceOverviewQuery,
} = attendanceApi;