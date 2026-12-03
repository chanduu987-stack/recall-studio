// Recall Studio Configuration
// You can either paste your Google OAuth 2.0 Web Client ID below before deploying,
// OR leave it blank and enter it anytime inside the app's Settings modal.

export const APP_CONFIG = {
  APP_NAME: "Recall Studio",
  // Example: "1234567890-abcdefg.apps.googleusercontent.com"
  GOOGLE_CLIENT_ID: "",

  // Non-sensitive Drive scope: only accesses folders/files created or opened by Recall Studio
  GOOGLE_SCOPES: [
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/userinfo.profile",
    "https://www.googleapis.com/auth/userinfo.email"
  ].join(" "),

  ROOT_FOLDER_NAME: "Recall Studio",
  DATA_FILE_NAME: "items.json",
  ATTACHMENTS_FOLDER_NAME: "attachments",

  DEFAULT_CATEGORIES: [
    "General",
    "AI & Prompts",
    "Design & UI",
    "Marketing & Growth",
    "Engineering & Code",
    "Business & Strategy",
    "Learning & Research",
    "Tools & Resources"
  ],

  // Deterministic keyword rules for zero-cost automatic categorization
  CATEGORY_RULES: {
    "AI & Prompts": ["prompt", "chatgpt", "gemini", "claude", "llm", "midjourney", "ai ", "agent", "workflow", "automation"],
    "Design & UI": ["figma", "ui", "ux", "design", "typography", "minimalist", "dribbble", "behance", "css", "branding"],
    "Marketing & Growth": ["seo", "marketing", "growth", "funnel", "copywriting", "linkedin", "content", "social", "brand", "sales"],
    "Engineering & Code": ["github", "javascript", "python", "react", "api", "pwa", "code", "developer", "sql", "docker", "tutorial"],
    "Business & Strategy": ["startup", "saas", "pricing", "strategy", "founder", "pitch", "finance", "productivity", "ops"],
    "Learning & Research": ["course", "lecture", "paper", "study", "guide", "book", "podcast", "explained", "deep dive"],
    "Tools & Resources": ["tool", "template", "extension", "free", "resource", "directory", "sheet", "notion"]
  }
};
