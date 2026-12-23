// 主进程入口：api 由商城注入。
exports.install = function (api) {
    api.logger('主进程入口已加载，数据目录:', api.dataDir);
    return function dispose() {
        api.logger('主进程入口已卸载');
    };
};
