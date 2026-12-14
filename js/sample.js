/* 肖题拾光 - 内置示例题库 */
(function (global) {
  'use strict';
  global.XS = global.XS || {};
  global.XS.SAMPLE_BANK = {
    name: '示例题库 · 学习入门',
    questions: [
      {
        stem: '“温故而知新”这句话出自下列哪部典籍？',
        type: 'single',
        options: [
          { key: 'A', text: '《论语》' },
          { key: 'B', text: '《孟子》' },
          { key: 'C', text: '《大学》' },
          { key: 'D', text: '《中庸》' }
        ],
        answer: ['A'],
        explanation: '“温故而知新，可以为师矣”出自《论语·为政》，意思是温习旧知识从而得到新的理解与体会，就可以成为老师了。'
      },
      {
        stem: '下列关于“刻意练习”的说法，正确的有（ ）。',
        type: 'multiple',
        options: [
          { key: 'A', text: '需要明确而具体的目标' },
          { key: 'B', text: '需要走出舒适区' },
          { key: 'C', text: '需要及时获得反馈' },
          { key: 'D', text: '练习时间越长效果一定越好' }
        ],
        answer: ['A', 'B', 'C'],
        explanation: '刻意练习强调有目标、专注、走出舒适区并及时获得反馈。单纯堆砌时间而不进行针对性改进，并不能保证效果，因此 D 错误。'
      },
      {
        stem: '艾宾浩斯遗忘曲线表明，遗忘的进程是先快后慢。',
        type: 'judge',
        options: [
          { key: 'A', text: '正确' },
          { key: 'B', text: '错误' }
        ],
        answer: ['A'],
        explanation: '艾宾浩斯通过无意义音节实验发现，遗忘在学习之后立即开始，最初速度很快，之后逐渐减慢，呈“先快后慢”的趋势。'
      },
      {
        stem: '根据记忆保持时间的长短，记忆一般可以分为（ ）。',
        type: 'single',
        options: [
          { key: 'A', text: '感觉记忆、短时记忆和长时记忆' },
          { key: 'B', text: '形象记忆和抽象记忆' },
          { key: 'C', text: '情景记忆和语义记忆' },
          { key: 'D', text: '外显记忆和内隐记忆' }
        ],
        answer: ['A'],
        explanation: '按信息保持时间划分，记忆分为感觉记忆（瞬时记忆）、短时记忆和长时记忆。其他选项是按内容或意识参与程度划分的。'
      },
      {
        stem: '番茄工作法中，一个标准“番茄钟”的专注时长通常是（ ）。',
        type: 'single',
        options: [
          { key: 'A', text: '15 分钟' },
          { key: 'B', text: '25 分钟' },
          { key: 'C', text: '45 分钟' },
          { key: 'D', text: '60 分钟' }
        ],
        answer: ['B'],
        explanation: '番茄工作法由弗朗西斯科·西里洛提出，标准做法是专注 25 分钟，然后休息 5 分钟，每完成四个番茄钟后进行一次较长休息。'
      },
      {
        stem: '下列哪些做法有助于提高复习效率？（ ）',
        type: 'multiple',
        options: [
          { key: 'A', text: '间隔重复，而不是一次性突击' },
          { key: 'B', text: '用自己的话复述知识点' },
          { key: 'C', text: '只反复阅读，不做自测' },
          { key: 'D', text: '把新知识与已有知识建立联系' }
        ],
        answer: ['A', 'B', 'D'],
        explanation: '间隔重复、主动回忆（复述）和建立知识联系都属于高效学习策略。只反复阅读而不自测会产生“熟悉感错觉”，效果较差。'
      },
      {
        stem: '“费曼学习法”的核心是向别人讲解知识，以检验自己是否真正理解。',
        type: 'judge',
        options: [
          { key: 'A', text: '正确' },
          { key: 'B', text: '错误' }
        ],
        answer: ['A'],
        explanation: '费曼学习法强调用简单通俗的语言把知识讲给外行听，讲不清楚的地方就是理解的薄弱点，需要回头重新学习。'
      },
      {
        stem: '在刷题过程中，建立错题本的主要作用是（ ）。',
        type: 'single',
        options: [
          { key: 'A', text: '增加做题数量' },
          { key: 'B', text: '记录并针对性弥补知识漏洞' },
          { key: 'C', text: '代替全部复习' },
          { key: 'D', text: '提高书写速度' }
        ],
        answer: ['B'],
        explanation: '错题本的价值不在于“抄题”，而在于定位错误原因、归纳同类问题并定期重做，从而有针对性地弥补知识漏洞。'
      },
      {
        stem: '关于“主动回忆”，下列说法正确的是（ ）。',
        type: 'single',
        options: [
          { key: 'A', text: '合上书本尝试回忆，比重复阅读更有效' },
          { key: 'B', text: '只有在考试前才需要使用' },
          { key: 'C', text: '回忆失败说明之前的学习完全无效' },
          { key: 'D', text: '主动回忆只适用于记忆类学科' }
        ],
        answer: ['A'],
        explanation: '主动回忆（提取练习）能强化记忆痕迹，通常比被动重复阅读更有效；回忆失败是发现漏洞的机会，并不意味着学习无效。'
      },
      {
        stem: '长时间学习后适当休息，有助于巩固记忆。',
        type: 'judge',
        options: [
          { key: 'A', text: '正确' },
          { key: 'B', text: '错误' }
        ],
        answer: ['A'],
        explanation: '休息尤其是睡眠，对记忆巩固具有重要作用。连续高强度学习而不休息，反而会降低注意力和学习效率。'
      },
      {
        stem: '下列属于“元认知”范畴的是（ ）。',
        type: 'single',
        options: [
          { key: 'A', text: '记住一个单词的拼写' },
          { key: 'B', text: '计划、监控和评价自己的学习过程' },
          { key: 'C', text: '快速计算一道数学题' },
          { key: 'D', text: '模仿老师的解题步骤' }
        ],
        answer: ['B'],
        explanation: '元认知是“对认知的认知”，包括元认知知识、元认知体验和元认知监控，核心是对自己学习过程的计划、监控与调节。'
      },
      {
        stem: '做选择题时，如果不确定答案，比较合理的策略是（ ）。',
        type: 'single',
        options: [
          { key: 'A', text: '直接放弃，不填写' },
          { key: 'B', text: '先排除明显错误的选项，再结合知识判断' },
          { key: 'C', text: '每次都选同一个字母' },
          { key: 'D', text: '反复修改直到考试结束' }
        ],
        answer: ['B'],
        explanation: '排除法能降低选项干扰、提高命中率；同时应结合已有知识进行判断。盲目固定选项或反复修改通常不利于得分。'
      }
    ]
  };
})(window);
