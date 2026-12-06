import fs from "fs";
import path from "path";

const distPath = process.env.KLARK_BUILD_OUT_DIR || "dist";
const serverPath = path.join("..", "backend", "public");

// Remove the old public folder if it exists
if (fs.existsSync(serverPath)) {
  fs.rmSync(serverPath, {
    recursive: true,
    force: true
  });
  console.log("Removed old files");
}

if (fs.existsSync(distPath)) {
  fs.renameSync(distPath, serverPath);
  console.log(`Moved ${distPath}`);
} else {
  console.error(`Client build output missing: ${distPath}`);
}
