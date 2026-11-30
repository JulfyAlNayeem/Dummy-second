export const prepareAuthHeaders = (headers: any): any => {
  const token =
    typeof window !== "undefined"
      ? window.sessionStorage.getItem("msg_token")
      : null;

  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  return headers;
};