/**
 * 启动器单测装载守卫（先于 e2e-launch 导入）：关闭启动器模块加载期的自动成轮
 * 边界（SYNAPSE_LAUNCH_LOG_DISABLE=1）——单测进程不需要真实轮目录；轮记录行为
 * 由 e2e-launch-log-round.test.ts 以显式 tmp 根直测。ESM 按导入语句顺序求值，
 * 本文件必须是 e2e-launch 之前的第一个导入。
 */
process.env.SYNAPSE_LAUNCH_LOG_DISABLE = '1'
