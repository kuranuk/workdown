import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// dist/index.html 1ファイルにまとめ、サーバーなしでも開けるようにする
export default defineConfig({
  plugins: [viteSingleFile()],
});
