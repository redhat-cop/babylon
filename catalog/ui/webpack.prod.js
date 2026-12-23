const { merge } = require('webpack-merge');
const MinimizerPlugin = require('minimizer-webpack-plugin');
const common = require('./webpack.common.js');

module.exports = merge(common('production'), {
  mode: 'production',
  devtool: 'source-map',
  output: {
    cssFilename: '[name].[contenthash:8].css',
    cssChunkFilename: '[name].[contenthash:8].bundle.css',
  },
  optimization: {
    // Since webpack 5.114 the default JS minifier is webpack's own instead of terser, and it
    // miscompiles react-dom: in processUpdateQueue it drops the payload assignment of the
    // `case 0` branch, so root.render() commits an empty tree and the app shows a blank page
    // without any error. Disable the built-in JS minifier and minify JS with terser again.
    // CSS stays on webpack's default minimizer ('...').
    minimizeOptions: { javascript: false },
    minimizer: [
      '...',
      new MinimizerPlugin({
        test: /\.[cm]?js(?:[?#].*)?$/i,
        minify: MinimizerPlugin.terserMinify,
        minimizerOptions: { compress: { passes: 2 } },
      }),
    ],
  },
});
