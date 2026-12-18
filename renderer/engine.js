
export const RAVION_ENGINE = {
  name: "RAVION Motion Engine",
  version: "1.0.0",
  status: "development"
};

export function validateProject(data) {
  if (!data || typeof data !== "object") {
    throw new Error("Project tidak valid");
  }

  return {
    valid: true,
    width: Number(data.width) || 1080,
    height: Number(data.height) || 1920,
    fps: Number(data.fps) || 30,
    duration: Number(data.duration) || 0
  };
}

export async function renderProject(project) {
  const settings = validateProject(project);

  return {
    success: false,
    status: "renderer_not_connected",
    message: "Rendering engine belum terintegrasi",
    settings
  };
}
